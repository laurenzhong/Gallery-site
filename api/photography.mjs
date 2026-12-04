import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const built = name => readFile(resolve("dist", name), "utf8");
let template;
let recentCoverPage;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function withCover(html, config, entry, renderer, photoScript) {
  const { printSections, homePage, ...publicEntry } = entry;
  const sections = homePage && renderer.photographySections(homePage);
  const { hero } = publicEntry;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const desktopMirror = mirror && config.desktopMirror?.src === hero.src ? config.desktopMirror : undefined;
  const formats = {};
  const frames = [];
  const visible = new Set(printSections?.flatMap(section => section.assets));
  const mainFrames = new Set(sections && renderer.homeSectionFrames(sections));
  for (const [asset, bytes] of Object.entries(config.printPreviews ?? {})) {
    if (visible.has(config.assetBase + asset)) {
      if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
      frames.push(`.plants-reference-photo[data-print="${asset}"]{background:center/cover no-repeat url(data:image/avif;base64,${bytes})}`);
    }
    if (mainFrames.has(config.assetBase + asset)) {
      frames.push(`#photography [data-home-frame="${asset}"]{background-image:url(data:image/avif;base64,${bytes});background-position:center;background-repeat:no-repeat;background-size:cover}#photography .landscape-main[data-home-frame="${asset}"]{background-size:contain}`);
    }
  }
  if (frames.length) html = html.replace("</body>", () => "<style>" + frames.join("") + "</style></body>");
  const initial = JSON.stringify({ ...publicEntry, mirror, desktopMirror, formats }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script>`;
  if (sections) head += '<noscript><style>#photography img[data-home-src]{display:none}</style></noscript>';
  if (config.imageOrigin) head = `<link rel="preconnect" href="${config.imageOrigin}">` + head;
  if (config.homePublication) {
    // This public document already identifies the cover. Start its single catalogue read
    // here instead of parsing the bootstrap and query strings for every other route.
    html = html.replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, "");
    head += `<script>
      if (window.top === window.self && !window.opener && !new URLSearchParams(location.search).has('studio-preview')) {
        document.documentElement.dataset.entryRoute = 'home';
        window.__galleryHomeEntry = {readPages:true, request:Promise.resolve(window.__photographyEntry)};
        window.__galleryHomePublication = fetch('/api/home-publication', {priority:'low'})
          .then(r => r.ok ? r.json() : undefined).then(body => body?.result).catch(() => undefined);
        window.__galleryBalconyPages = window.__galleryHomePublication.then(data => data?.publication);
      }
    </script>`;
  }
  if (hero?.src?.startsWith(config.assetBase) && hero.width > 0 && hero.height > 0) {
    const photoUrl = (config.mediaBase ?? config.assetBase) + hero.src.slice(config.assetBase.length);
    const src = escapeHtml(photoUrl + config.fallback);
    const srcset = escapeHtml(config.candidates.map(candidate => photoUrl + candidate).join(", "));
    const responsive = `srcset="${srcset}" sizes="100vw"`;
    const preload = mirror ? `type="image/webp" href="${mirror.fallback}" imagesrcset="${mirror.srcset}"` : `href="${src}" imagesrcset="${srcset}"`;
    const narrow = desktopMirror ? 'media="(width < 960px)"' : '';
    head = `<link rel="preload" as="image" fetchpriority="high" ${narrow} ${preload} imagesizes="100vw">` + head;
    if (desktopMirror) head = `<link rel="preload" as="image" fetchpriority="high" media="(min-width: 960px)" type="image/jpeg" href="${desktopMirror.fallback}" imagesrcset="${desktopMirror.srcset}" imagesizes="100vw">` + head;
    const title = escapeHtml(entry.pageTitle?.trim() || "Photography");
    const photo = `<img class="hero-image" data-entry-cover ${responsive} src="${src}" width="${Number(hero.width)}" height="${Number(hero.height)}" alt="" fetchpriority="high">`;
    const desktop = desktopMirror ? `<source media="(min-width: 960px)" type="image/jpeg" srcset="${desktopMirror.srcset}" sizes="100vw">` : '';
    const picture = mirror ? `<picture>${desktop}<source type="image/webp" srcset="${mirror.srcset}" sizes="100vw">${photo}</picture>` : photo;
    const firstScreen = `<main><section class="page-title-band"><h1>${title}</h1></section><section class="hero">${picture}</section><!--entry-gallery--></main>`;
    const coverStyle = config.coverFrame?.src === hero.src
      ? '<style>.hero-image[data-entry-cover]{background-image:url(data:image/webp;base64,' + config.coverFrame.image + ')}</style>' : '';
    html = html.replace('<!--photography-cover--></div>', () => `${firstScreen}</div>${coverStyle}`);
  }
  if (sections) {
    const state = JSON.stringify(sections).replace(/</g, "\\u003c");
    const markup = renderer.photographyGallery(sections, formats).replace(/<img\b[^>]*\bdata-home-src="[^"]+"[^>]*>/g, image => {
      const native = image.replace(/\bdata-home-(srcset|src)=/g, "$1=").replace(/\sdata-home-rail=""/g, "");
      return image + "<noscript>" + native + "</noscript>";
    });
    if (!html.includes("<!--entry-gallery-->")) {
      html = html.replace("<!--photography-cover-->", "<main><!--entry-gallery--></main>");
    }
    html = html.replace("<!--entry-gallery-->", () => markup)
      .replace("</body>", () => `<script>window.__photographyEntry.sections=${state};${photoScript}</script></body>`);
  }
  // The preload scanner needs the mobile viewport before choosing a cover.
  const metadata = [];
  html = html.replace(/<meta (?:charset=|name="viewport")[^>]*>/gi, tag => { metadata.push(tag); return ""; });
  return html.replace("<head>", () => "<head>" + metadata.join("") + head);
}

export default async function handler(request, response) {
  const configFile = () => built("photography-entry.json").then(JSON.parse).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  template ??= Promise.all([readFile(resolve("dist-ssr/photography.html"), "utf8"), configFile(),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
    readFile(resolve("dist-ssr/homepage-photos.js"), "utf8")])
    .catch(error => { template = undefined; throw error; });
  const [shell, config, renderer, photoScript] = await template;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!config) {
    response.setHeader("Cache-Control", "no-store");
    return response.status(200).send(shell);
  }
  // On the first slide the browser can paint progressive scans as they arrive.
  // Keep the old photo visible during a transition and preserve the error message.
  const firstSlide = '#photography .landscape-main:not(:has(.landscape-image-unavailable)) > .landscape-image--active[data-ready="false"]:first-child{opacity:1;background:transparent;color:transparent}';
  const html = shell.replace("</head>", () => `<style>${config.fonts}${firstSlide}</style></head>`);
  try {
    const result = await fetch(config.queryUrl, { signal: AbortSignal.timeout(2500) });
    if (!result.ok) throw new Error("Cover lookup unavailable");
    const { result: entry } = await result.json();
    const document = withCover(html, config, entry, renderer, photoScript);
    recentCoverPage = entry?.hero ? { document, expires: Date.now() + 60_000 } : undefined;
    response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=60, stale-while-revalidate=60");
    response.status(200).send(document);
  } catch {
    // Bridge a brief CMS timeout with a recent successful read on this instance.
    response.setHeader("Cache-Control", "no-store");
    response.status(200).send(recentCoverPage?.expires > Date.now() ? recentCoverPage.document : html);
  }
}
