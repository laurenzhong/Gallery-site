import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

let template;
export default async function handler(request, response) {
  template ??= Promise.all([
    readFile(resolve("dist-ssr/entry.html"), "utf8"),
    readFile(resolve("dist/index.html"), "utf8"),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
  ]).catch(error => { template = undefined; throw error; });
  const [shell, fallback, renderer] = await template;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  if (renderer.readingQueryUrl) {
    try {
      const query = await fetch(renderer.readingQueryUrl, { signal: AbortSignal.timeout(3000) });
      if (query.ok) {
        const { result } = await query.json();
        const url = new URL(request.url, "https://localhost");
        const match = /^\/stories\/([^/]+)\/?$/.exec(url.pathname);
        const slug = match ? decodeURIComponent(match[1]) : url.searchParams.get("slug");
        const markup = renderer.readingMarkup(result, slug);
        if (markup) {
          const state = JSON.stringify(result).replace(/</g, "\\u003c");
          const html = shell.replace('<div id="root"></div>', () =>
            '<div id="root">' + markup + '</div><script>window.__readingDocument=' + state + '</script>');
          response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
          response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
          return response.end(html);
        }
      }
    } catch {
      // The client reads the current publication if the server read times out.
    }
  }
  return response.end(fallback);
}
