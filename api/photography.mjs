import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { previewRule } from "../server/home-preview-sheet.mjs";

const built = name => readFile(resolve("dist", name), "utf8");
let template;
let recentCoverPage;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function withCover(html, config, entry) {
  const { printSections, ...publicEntry } = entry;
  const { hero } = publicEntry;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const desktopMirror = mirror && config.desktopMirror?.src === hero.src ? config.desktopMirror : undefined;
  const formats = {};
  const visible = new Set(printSections?.flatMap(section => section.assets));
  const previews = Object.entries(config.printPreviews ?? {});
  const active = previews.filter(([asset]) => visible.has(config.assetBase + asset));
  for (const [asset] of active) {
    if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
  }
  if (active.length) {
    // On a publication change, only expose previews still placed on the page.
    const styles = config.previewSheet && active.length === previews.length && active.length === visible.size
      ? `<link rel="stylesheet" href="${config.previewSheet}">`
      : "<style>" + active.map(([asset, bytes]) => previewRule(asset, bytes)).join("") + "</style>";
    html = html.replace("</body>", () => styles + "</body>");
  }
  const initial = JSON.stringify({ ...publicEntry, mirror, desktopMirror, formats }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script>`;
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
    const firstScreen = `<main><section class="page-title-band"><h1>${title}</h1></section><section class="hero">${picture}</section></main>`;
    const coverStyle = config.coverFrame?.src === hero.src
      ? '<style>.hero-image[data-entry-cover]{background-image:url(data:image/webp;base64,' + config.coverFrame.image + ')}</style>' : '';
    html = html.replace('<!--photography-cover--></div>', () => `${firstScreen}</div>${coverStyle}`);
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
  template ??= Promise.all([readFile(resolve("dist-ssr/photography.html"), "utf8"), configFile()])
    .catch(error => { template = undefined; throw error; });
  const [shell, config] = await template;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!config) {
    response.setHeader("Cache-Control", "no-store");
    return response.status(200).send(shell);
  }
  const html = shell.replace("</head>", () => `<style>${config.fonts}</style></head>`);
  try {
    const result = await fetch(config.queryUrl, { signal: AbortSignal.timeout(2500) });
    if (!result.ok) throw new Error("Cover lookup unavailable");
    const { result: entry } = await result.json();
    const document = withCover(html, config, entry);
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
