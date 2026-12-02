import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const built = name => readFile(resolve("dist", name), "utf8");
let template;
let recentCoverPage;

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function restoreHomePosition() {
  if (window.self !== window.top || window.opener || history.scrollRestoration !== "auto") return;
  const entries = window.navigation;
  const entryKey = entries?.currentEntry?.key;
  if (!entryKey) return;
  const homeUrl = location.href;
  const positionsKey = "queenstown.homeScrollPositions";
  let revision;
  let publicationReady;
  function publishedLayout() {
    publicationReady ??= Promise.resolve(window.__galleryHomePublication).then(async data => {
      if (!data?.publication || !Array.isArray(data.photos)) return;
      const home = data.publication.pages?.find(page => page.pageKey === "home");
      if (!home && !data.homepageLayout) return;
      const version = JSON.stringify([window.__photographyEntry?.hero, home, data.homepageLayout,
        data.photos.map(photo => [photo.id, photo.updatedAt])]);
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(version));
      revision = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
    }).catch(() => {});
    return publicationReady;
  }
  document.addEventListener("DOMContentLoaded", publishedLayout, { once: true });
  function recentPositions() {
    const positions = JSON.parse(sessionStorage.getItem(positionsKey) || "[]");
    if (!Array.isArray(positions)) return [];
    const cutoff = Date.now() - 30 * 60 * 1000;
    return positions.filter(item => Array.isArray(item) && typeof item[0] === "string" &&
      Number.isFinite(item[1]) && item[1] > 0 && item[2] > cutoff);
  }
  let lastScrollY = 0;
  addEventListener("scroll", () => { lastScrollY = scrollY; }, { passive: true });
  function remember(key) {
    if (!key) return;
    try {
      const saved = recentPositions();
      const next = saved.filter(item => item[0] !== key);
      if (!lastScrollY && next.length === saved.length) return;
      if (lastScrollY > 0 && revision) next.push([key, lastScrollY, Date.now(), revision]);
      sessionStorage.setItem(positionsKey, JSON.stringify(next.slice(-8)));
    } catch { /* Native restoration also works when session storage is unavailable. */ }
  }
  entries.addEventListener("currententrychange", event => {
    if (event.from?.url === homeUrl && event.from.key !== entries.currentEntry?.key) remember(event.from.key);
  });
  addEventListener("pagehide", () => {
    if (location.href === homeUrl) remember(entries.currentEntry?.key);
  });
  if (performance.getEntriesByType("navigation")[0]?.type !== "back_forward") return;
  let saved;
  try { saved = recentPositions().find(item => item[0] === entryKey); } catch { return; }
  if (!saved?.[3]) return;
  const y = saved[1];

  // Native restoration can be clamped to the height of the cover before the
  // published gallery mounts. Yield to any input during that interval.
  const pending = new AbortController();
  const { signal } = pending;
  for (const event of ["pointerdown", "wheel", "keydown", "touchstart", "pagehide"]) {
    addEventListener(event, () => pending.abort(), { capture: true, passive: true, once: true, signal });
  }
  document.addEventListener("DOMContentLoaded", async () => {
    const root = document.getElementById("root");
    await publishedLayout();
    if (!root || signal.aborted || saved[3] !== revision) { pending.abort(); return; }
    // The pinned rail adds up to half a desktop viewport after its effect
    // measures it. Native scroll anchoring also reacts to that size change.
    // Restore after the measurement, including when the rail does not overflow.
    const layout = new ResizeObserver(restore);
    const railChanges = new MutationObserver(restore);
    let restoreFrame;
    function restore() {
      const gallery = root.querySelector("#photography");
      if (!gallery) return;
      const stage = gallery.querySelector(".gallery-rail-stage");
      if (stage && matchMedia("(prefers-reduced-motion: no-preference)").matches &&
          !stage.style.getPropertyValue("--gallery-horizontal-distance")) {
        railChanges.observe(stage, { attributes: true, attributeFilter: ["style"] });
        return;
      }
      const maxY = document.documentElement.scrollHeight - document.documentElement.clientHeight;
      if (maxY < y - 2) return;
      layout.disconnect();
      railChanges.disconnect();
      restoreFrame = requestAnimationFrame(() => {
        if (location.href === homeUrl && Math.abs(scrollY - y) > 2) {
          window.scrollTo({ top: y, behavior: "instant" });
        }
        pending.abort();
      });
    }
    signal.addEventListener("abort", () => {
      layout.disconnect();
      railChanges.disconnect();
      cancelAnimationFrame(restoreFrame);
    }, { once: true });
    layout.observe(root);
  }, { once: true, signal });
}

function withCover(html, config, entry) {
  const { printSections, ...publicEntry } = entry;
  const { hero } = publicEntry;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const desktopMirror = mirror && config.desktopMirror?.src === hero.src ? config.desktopMirror : undefined;
  const formats = {};
  const frames = [];
  const visible = new Set(printSections?.flatMap(section => section.assets));
  for (const [asset, bytes] of Object.entries(config.printPreviews ?? {})) {
    if (visible.has(config.assetBase + asset)) {
      if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
      frames.push(`.plants-reference-photo[data-print="${asset}"]{background:center/cover no-repeat url(data:image/avif;base64,${bytes})}`);
    }
  }
  if (frames.length) html = html.replace("</body>", () => "<style>" + frames.join("") + "</style></body>");
  const initial = JSON.stringify({ ...publicEntry, mirror, desktopMirror, formats }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script><script data-home-scroll>(${restoreHomePosition.toString()})()</script>`;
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
