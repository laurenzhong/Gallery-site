import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const built = name => readFile(resolve("dist", name), "utf8");
let template;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function withCover(html, config, entry) {
  const { hero } = entry;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const initial = JSON.stringify({ ...entry, mirror }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script>`;
  if (hero?.src?.startsWith(config.assetBase) && hero.width > 0 && hero.height > 0) {
    const photoUrl = (config.mediaBase ?? config.assetBase) + hero.src.slice(config.assetBase.length);
    const src = escapeHtml(photoUrl + config.fallback);
    const srcset = escapeHtml(config.candidates.map(candidate => photoUrl + candidate).join(", "));
    const responsive = `srcset="${srcset}" sizes="100vw"`;
    const preload = mirror ? `type="image/webp" href="${mirror.fallback}" imagesrcset="${mirror.srcset}"` : `href="${src}" imagesrcset="${srcset}"`;
    head = `<link rel="preload" as="image" fetchpriority="high" ${preload} imagesizes="100vw">` + head;
    const title = escapeHtml(entry.pageTitle?.trim() || "Photography");
    const photo = `<img class="hero-image" ${responsive} src="${src}" width="${Number(hero.width)}" height="${Number(hero.height)}" alt="" fetchpriority="high">`;
    const picture = mirror ? `<picture><source type="image/webp" srcset="${mirror.srcset}" sizes="100vw">${photo}</picture>` : photo;
    const firstScreen = `<div class="site-header" aria-hidden="true"></div><main><section class="page-title-band"><h1>${title}</h1></section><section class="hero">${picture}</section></main>`;
    html = html.replace('<div id="root"></div>', () => `<div id="root">${firstScreen}</div>`);
  }
  // The responsive preload scanner needs the mobile viewport first. Discover
  // the render-blocking styles before the shared route bootstrap scripts.
  const metadata = [];
  const stylesheets = [];
  html = html.replace(/<meta (?:charset=|name="viewport")[^>]*>/gi, tag => { metadata.push(tag); return ""; });
  html = html.replace(/<link rel="stylesheet"[^>]*>/gi, tag => { stylesheets.push(tag); return ""; });
  return html.replace("<head>", () => "<head>" + metadata.join("") + head + stylesheets.join(""));
}

export default async function handler(request, response) {
  const configFile = () => built("photography-entry.json").then(JSON.parse).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  template ??= Promise.all([built("index.html"), configFile()])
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
    response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=60");
    response.status(200).send(document);
  } catch {
    // Keep the normal browser read and retry path if the CMS is unavailable.
    response.setHeader("Cache-Control", "no-store");
    response.status(200).send(html);
  }
}
