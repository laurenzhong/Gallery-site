import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function readingCoverStyle(markup) {
  const asset = / data-reading-cover="([a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp))"/i.exec(markup)?.[1];
  if (!asset) return "";
  const frame = await readFile(resolve("dist/assets/prints-v1", asset, "160.webp")).catch(() => undefined);
  if (!frame) return "";
  return '<style>img[data-reading-cover="' + asset + '"]{background:center/cover no-repeat url(data:image/webp;base64,' +
    frame.toString("base64") + ')}</style>';
}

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
        const journalDocumentMenu = !slug && ["/journal", "/journal/", "/api/reading"].includes(url.pathname) &&
          !["preview", "studio-preview", "page-content-preview", "page-draft"].some(key => url.searchParams.has(key)) &&
          request.headers?.["sec-fetch-dest"] !== "iframe";
        const markup = renderer.readingMarkup(result, slug, journalDocumentMenu);
        if (markup) {
          const state = JSON.stringify(result).replace(/</g, "\\u003c");
          const cover = await readingCoverStyle(markup);
          const html = shell.replace('</head>', () => cover + '</head>').replace('<div id="root"></div>', () =>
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
