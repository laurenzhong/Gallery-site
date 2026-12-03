import { filenameSlug, htmlEscape, photoPagePath } from "../server/photoPage.mjs";

const query = `*[_type=="photo" && !(_id in path("drafts.**")) && !(_id in path("versions.**"))
  && isHidden!=true && category->isVisible!=false && defined(image.asset->url)
  && length(title)>0 && length(coalesce(sourceFilename,image.asset->originalFilename))>0] | order(sortOrder asc,date desc,_id asc){
    "id":_id,title,altText,"filename":coalesce(sourceFilename,image.asset->originalFilename),
    "src":image.asset->url,"dimensions":image.asset->metadata.dimensions,"crop":image.crop
  }`;

function imageView(photo, project, dataset) {
  const url = new URL(photo.src);
  if (url.origin !== "https://cdn.sanity.io" || !url.pathname.startsWith("/images/" + project + "/" + dataset + "/")) return;
  const { width, height } = photo.dimensions ?? {};
  if (![width,height].every(n => Number.isSafeInteger(n) && n > 0)) return;
  const file = url.pathname.split("/").at(-1);
  const onSite = project==="zj2ik922" && dataset==="production" && /^[a-f\d]+-\d+x\d+\.[a-z\d]+$/i.test(file);
  let w = width, h = height;
  if (photo.crop) {
    const edges = ["left","top","right","bottom"].map(name => photo.crop[name] ?? 0);
    if (!edges.every(n => Number.isFinite(n) && n >= 0 && n < 1)) return;
    const [left,top,right,bottom] = edges.map((n,i) => Math.round(n * (i % 2 ? height : width)));
    w -= left + right; h -= top + bottom;
    if (w < 1 || h < 1) return;
    if (left || top || right || bottom) url.searchParams.set("rect", [left,top,w,h].join(","));
  }
  const rendition = n => {
    const src = new URL(url);
    src.searchParams.set("w", String(n)); src.searchParams.set("q","90");
    src.searchParams.set("auto","format"); src.searchParams.set("fit","max");
    return onSite ? "/gallery-media/"+file+src.search : src.href;
  };
  const widths = [...new Set([480,640,960,1280,1600,2560,w].map(n => Math.min(n,w)))];
  const image = '<img width="'+w+'" height="'+h+'" alt="'+htmlEscape(photo.altText || photo.title)+'" src="'+htmlEscape(rendition(Math.min(w,960)))+
    '" srcset="'+widths.map(n => htmlEscape(rendition(n))+" "+n+"w").join(", ")+'" sizes="(min-aspect-ratio: '+w+'/'+h+') '+(100*w/h).toFixed(2)+'vh, 100vw">';
  return {image, share:rendition(Math.min(w,1200))};
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Vercel-CDN-Cache-Control", "no-store");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  const finish = (status, title, view, link, canonical, share) => {
    response.statusCode = status;
    const head = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
    const stylesheet = '<style>body{margin:0;padding:12px;background:#121212;color:#f4f1eb;font:16px/1.5 system-ui;text-align:center}img{display:block;width:auto;height:auto;max-width:100%;max-height:84vh;margin:auto}h1{font-size:1.2rem}a{color:inherit}</style>';
    response.end(request.method === "HEAD" ? undefined : '<!doctype html><html lang="en"><head>'+head+'<title>'+htmlEscape(title)+
      ' | Queenstown Gallery</title>'+(canonical?'<link rel="canonical" href="'+htmlEscape(canonical)+'"><meta property="og:url" content="'+htmlEscape(canonical)+
        '"><meta property="og:title" content="'+htmlEscape(title)+' | Queenstown Gallery"><meta property="og:image" content="'+htmlEscape(new URL(share,canonical).href)+'">':'')+
      stylesheet+'</head><body><main>'+view+'<h1>'+htmlEscape(title)+'</h1>'+link+'</main></body></html>');
  };
  const missing = () => finish(404,"Photograph unavailable","","<a href=\"/\">Return to photography</a>");
  const retry = () => finish(503,"Could not check this photograph","","<a href=\"?view=photo\">Try again</a>");
  const url = new URL(request.url,"https://localhost");
  const studioReferrer = /^https?:\/\/[^/]+\/studio\/presentation(?:[/?#]|$)/.test(request.headers?.referer ?? "");
  if (!["GET","HEAD"].includes(request.method) || ["preview","page-draft","page-content-preview","studio-preview"].some(k => url.searchParams.has(k)) ||
    request.headers?.["sec-fetch-dest"] === "iframe" || studioReferrer) return missing();
  try {
    const pathMatch = /^\/photos\/([^/]+)\/?$/.exec(url.pathname);
    const slug = pathMatch ? decodeURIComponent(pathMatch[1]) : url.searchParams.get("slug");
    if (!slug || slug.length > 1024) return missing();
    const project = process.env.VITE_SANITY_PROJECT_ID, dataset = process.env.VITE_SANITY_DATASET || "production";
    if (!project) return retry();
    const api = new URL("https://"+project+".api.sanity.io/v2025-02-19/data/query/"+encodeURIComponent(dataset));
    api.search = new URLSearchParams({ perspective:"published", returnQuery:"false", query });
    const upstream = await fetch(api, { cache:"no-store", credentials:"omit", signal:AbortSignal.timeout(5000) });
    if (!upstream.ok) return retry();
    const { result } = await upstream.json();
    if (!Array.isArray(result)) return retry();
    const photo = result.find(p => {
      if (!p.filename || !p.title) return false;
      const name = filenameSlug(p.filename);
      const decoded = decodeURIComponent(photoPagePath(name).slice("/photos/".length));
      return slug === decoded || (!pathMatch && slug === name);
    });
    if (!photo) return missing();
    const view = imageView(photo,project,dataset);
    if (!view) return missing();
    const pathname = photoPagePath(filenameSlug(photo.filename));
    const canonical = new URL(pathname,process.env.VITE_SITE_URL || process.env.SITE_URL || "https://www.queenstown.top").href;
    finish(200,photo.title,view.image,'<a href="'+pathname+'">Open gallery viewer</a>',canonical,view.share);
  } catch { return retry(); }
}
