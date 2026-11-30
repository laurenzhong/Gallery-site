import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

let template;
async function loadTemplate() {
  const [shell, fallback, cover, renderer] = await Promise.all([
    readFile(resolve("dist-ssr/entry.html"), "utf8"),
    readFile(resolve("dist/index.html"), "utf8"),
    readFile(resolve("dist-ssr/balcony-images.json"), "utf8").catch(error => {
      if (error.code === "ENOENT") return "null";
      throw error;
    }),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
  ]);
  return { shell, fallback, mirror: JSON.parse(cover), renderer };
}

export default async function handler(_request, response) {
  template ??= loadTemplate().catch(error => { template = undefined; throw error; });
  const { shell, fallback, mirror, renderer } = await template;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  if (renderer.balconyQueryUrl) {
    try {
      const result = await fetch(renderer.balconyQueryUrl, { signal: AbortSignal.timeout(3000) });
      if (result.ok) {
        const { result: pages } = await result.json();
        const entry = renderer.balconyDocument(pages, mirror);
        if (entry) {
          const state = JSON.stringify({ pages, mirror: entry.mirror, galleryMirrors: entry.galleryMirrors }).replace(/</g, "\\u003c");
          const html = shell.replace("<style>", () => entry.preload + "<style>")
            .replace('<div id="root"></div>', () => '<div id="root">' + entry.markup + '</div><style id="balcony-photo-frames">' + entry.baseStyles + '</style><script>window.__balconyDocument=' + state + '</script>');
          response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
          response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
          return response.end(html);
        }
      }
    } catch {
      // A fresh browser read also covers legacy layouts and transient CMS failures.
    }
  }
  response.end(fallback);
}
