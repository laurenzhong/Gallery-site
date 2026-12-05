import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { archiveDocumentBody, hasArchivePublication } from "../server/archive-publication.mjs";

let template;

async function loadTemplate() {
  const [shell, rows, renderer, publication] = await Promise.all([
    readFile(resolve("dist-ssr/entry.html"), "utf8"),
    readFile(resolve("dist-ssr/rows.js"), "utf8"),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
    readFile(resolve("dist-ssr/archive-publication.json"), "utf8").then(JSON.parse).catch(error => {
      if (error.code !== "ENOENT") throw error;
    }),
  ]);
  const [before, after] = shell.split('<div id="root"></div>');
  return { before: before + '<div id="root">' + renderer.archiveHeader, after, rows, renderer, publication };
}

function cachePublication(response) {
  response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
  response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=60");
}

export default async function handler(request, response) {
  template ??= loadTemplate().catch(error => { template = undefined; throw error; });
  const { before, after, rows, renderer, publication } = await template;
  const params = new URL(request.url, "https://localhost").searchParams;
  const year = params.get("year");
  const frame = params.get("frame");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (hasArchivePublication(publication)) {
    const body = archiveDocumentBody(renderer, rows, publication, year, frame);
    cachePublication(response);
    return response.end(before + body + after);
  }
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
        if (hasArchivePublication(documents)) {
          body = archiveDocumentBody(renderer, rows, documents, year, frame);
          rendered = true;
        }
      }
    }
  } catch {
    // The original browser loader retries independently after an upstream failure.
  } finally {
    clearTimeout(flush);
  }
  if (!response.headersSent && rendered) cachePublication(response);
  response.end((response.headersSent ? "" : before) + body + after);
}
