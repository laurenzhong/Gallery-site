const route = '/gallery-v1';
const galleryOrigin = 'https://www.queenstown.top';
const sanityOrigin = 'https://cdn.sanity.io/images/zj2ik922/production/';
const assetName = '[a-f0-9]{40}-[1-9][0-9]*x[1-9][0-9]*\\.(?:jpe?g|png|webp|avif|gif|tiff?)';
const printPath = new RegExp(`^/assets/prints-v1/${assetName}/[1-9][0-9]*(?:\\.[a-f0-9]{12})?\\.(?:avif|jpg|webp)$`, 'i');
const mirrorPath = /^\/assets\/(?:cover-[1-9][0-9]*-[a-f0-9]{12}\.(?:avif|jpg|webp)|about-[1-9][0-9]*-[a-f0-9]{8}\.webp)$/;
const mediaPath = new RegExp(`^/gallery-media/(${assetName})$`, 'i');
const imageType = /^image\/(?:avif|jpeg|webp|png|gif|tiff|bmp)$/;
const transforms = new Set(['w', 'h', 'q', 'fit', 'auto', 'fm', 'rect', 'crop', 'fp-x', 'fp-y', 'flip', 'bg', 'dpr', 'blur', 'sharp', 'orient']);

function error(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
}

function resolvePhoto(url) {
  if (!url.pathname.startsWith(`${route}/`)) return;
  const path = url.pathname.slice(route.length);
  if (!url.search && (printPath.test(path) || mirrorPath.test(path))) {
    return { origin: galleryOrigin + path, key: route.slice(1) + path };
  }
  const media = mediaPath.exec(path);
  if (!media || url.search.length > 600) return;
  for (const [key] of url.searchParams) if (!transforms.has(key)) return;
  return { origin: sanityOrigin + media[1] + url.search, negotiated: url.searchParams.get('auto') === 'format' };
}

function imageHeaders(contentType, length, permanent, negotiated) {
  const headers = new Headers({
    'Content-Type': contentType,
    'Cache-Control': permanent ? 'public, max-age=31536000, immutable, no-transform' : 'public, max-age=86400, s-maxage=604800, no-transform',
    'Access-Control-Allow-Origin': '*',
    'Timing-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  if (length != null) headers.set('Content-Length', String(length));
  if (negotiated) headers.set('Vary', 'Accept');
  return headers;
}

function sendImage(response, method, source) {
  const headers = new Headers(response.headers);
  headers.set('X-Gallery-Cache', source);
  return new Response(method === 'HEAD' ? null : response.body, { headers });
}

async function cacheKey(requestUrl, accept) {
  const url = new URL(requestUrl);
  if (accept) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(accept));
    url.searchParams.set('__format', Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''));
  }
  return new Request(url);
}

export default {
  async fetch(request, env, context) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return error(405);
    const photo = resolvePhoto(new URL(request.url));
    if (!photo) return error(404);
    const accept = photo.negotiated ? request.headers.get('Accept') ?? '*/*' : '';
    if (accept.length > 512) return error(400);
    const key = await cacheKey(request.url, accept);
    const edge = caches.default;
    const cached = await edge.match(key).catch(() => undefined);
    if (cached) return sendImage(cached, request.method, 'EDGE');

    const readObject = request.method === 'HEAD' ? 'head' : 'get';
    if (photo.key && env.PHOTOS) {
      const object = await env.PHOTOS[readObject](photo.key).catch(() => undefined);
      const type = object?.httpMetadata?.contentType;
      if (type && imageType.test(type)) {
        const response = new Response(object.body ?? null, { headers: imageHeaders(type, object.size, true, false) });
        if (request.method === 'GET') context.waitUntil(edge.put(key, response.clone()).catch(() => {}));
        return sendImage(response, request.method, 'R2');
      }
    }

    let upstream;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 10000);
    try {
      upstream = await fetch(photo.origin, {
        method: request.method, redirect: 'manual',
        headers: accept ? { Accept: accept } : undefined,
        signal: abort.signal,
      });
    } catch (cause) {
      console.warn('Gallery image origin request failed', cause?.name, cause?.message);
      return error(503);
    } finally {
      clearTimeout(timeout);
    }
    if (upstream.status !== 200) {
      await upstream.body?.cancel();
      if (upstream.status !== 404) console.warn('Gallery image origin returned HTTP', upstream.status);
      return error(upstream.status === 404 ? 404 : 503);
    }
    const type = upstream.headers.get('Content-Type')?.split(';')[0];
    if (!type || !imageType.test(type)) {
      await upstream.body?.cancel();
      return error(502);
    }
    const length = upstream.headers.get('Content-Length');
    const response = new Response(upstream.body, { headers: imageHeaders(type, length, Boolean(photo.key), photo.negotiated) });
    if (request.method === 'GET') {
      context.waitUntil(edge.put(key, response.clone()).catch(() => {}));
      if (photo.key && env.PHOTOS && length && Number(length) <= 10 * 1024 * 1024) {
        const copy = response.clone();
        context.waitUntil(copy.arrayBuffer().then(bytes => env.PHOTOS.put(photo.key, bytes, {
          httpMetadata: { contentType: type },
        })).catch(() => {}));
      }
    }
    return sendImage(response, request.method, 'ORIGIN');
  },
};
