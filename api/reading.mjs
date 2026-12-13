import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function readingCoverStyle(markup, renderer) {
  const asset = / data-reading-cover="([a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp))"/i.exec(markup)?.[1];
  if (!asset) return "";
  const frame = renderer.readingCoverFrameUrl(asset);
  return '<style>img[data-reading-cover="' + asset + '"]{background:center/cover no-repeat url("' + frame + '")}</style>';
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
      const url = new URL(request.url, "https://localhost");
      const match = /^\/stories\/([^/]+)\/?$/.exec(url.pathname);
      const slug = match ? decodeURIComponent(match[1]) : url.searchParams.get("slug");
      const result = slug ? await renderer.loadStoryDocument(slug) :
        await fetch(renderer.readingQueryUrl, { signal: AbortSignal.timeout(3000) }).then(query =>
          query.ok ? query.json().then(body => body.result) : undefined);
      if (result) {
        const markup = slug ? renderer.storyMarkup(result, slug) : renderer.readingMarkup(result, url.searchParams.get("view") === "full");
        if (markup) {
          const state = JSON.stringify(result).replace(/</g, "\\u003c");
          const cover = readingCoverStyle(markup, renderer);
          const stateName = slug ? "__storyDocument" : "__readingDocument";
          // Apply the grid before the route's client chunk loads, including on slow connections.
          const page = slug ? shell : shell.replace(/<title>[^<]*<\/title>/, () =>
            '<title>Stories | Queenstown.top</title><link rel="canonical" href="/journal"><style>' + renderer.journalCss + '</style>');
          const html = page.replace('</head>', () => cover + '</head>').replace('<div id="root"></div>', () =>
            '<div id="root">' + markup + '</div><script>window.' + stateName + '=' + state + '</script>');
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
