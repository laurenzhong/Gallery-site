import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

let template;

async function loadTemplate() {
  const [shell, rows, renderer] = await Promise.all([
    readFile(resolve("dist/index.html"), "utf8"),
    readFile(resolve("dist-ssr/rows.js"), "utf8"),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
  ]);
  const early = [];
  const ordered = shell.replace(/<meta (?:charset=|name="viewport")[^>]*>|<link rel="stylesheet"[^>]*>/gi, tag => {
    early.push(tag);
    return "";
  }).replace("<head>", () => "<head>" + early.join("") + '<meta id="archive-server-document" name="application-name" content="Photo archive">');
  const [before, after] = ordered.split('<div id="root"></div>');
  return { before: before + '<div id="root">' + renderer.archiveHeader, after, rows, renderer };
}

export default async function handler(request, response) {
  template ??= loadTemplate().catch(error => { template = undefined; throw error; });
  const { before, after, rows, renderer } = await template;
  const params = new URL(request.url, "https://localhost").searchParams;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");

  // On a slow catalogue read, let the browser paint the title and fetch styles immediately.
  const flush = setTimeout(() => response.write(before), 220);
  let body = "</div>";
  let rendered = false;
  try {
    if (renderer.queryUrl) {
      const result = await fetch(renderer.queryUrl, { signal: AbortSignal.timeout(3500) });
      if (result.ok) {
        const { result: documents } = await result.json();
        const markup = renderer.archiveMarkup(documents, params.get("year"), params.get("frame"));
        const state = JSON.stringify(documents).replace(/</g, "\\u003c");
        body = markup + "</div><script>" + rows + "</script><script>window.__archiveDocument=" + state + "</script>";
        rendered = true;
      }
    }
  } catch {
    // The original browser loader retries independently after an upstream failure.
  } finally {
    clearTimeout(flush);
  }
  if (!response.headersSent && rendered) {
    response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=60");
  }
  response.end((response.headersSent ? "" : before) + body + after);
}
