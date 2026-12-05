import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { renderPhotographyEntry } from "../scripts/render-photography-entry.mjs";

const read = file => readFile(resolve(file), "utf8");
const cataloguePath = "/api/home-speed-baseline?catalogue=1";
let config;
let template;
let recentPage;

function loadConfig() {
  config ??= read("dist/photography-entry.json").then(JSON.parse).catch(error => {
    config = undefined;
    throw error;
  });
  return config;
}

function cache(response, seconds) {
  response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
  response.setHeader("Vercel-CDN-Cache-Control", `public, s-maxage=${seconds}, stale-while-revalidate=${seconds}`);
}

async function sendCatalogue(request, response) {
  try {
    const { homePublication } = await loadConfig();
    const upstream = new URL(homePublication.url);
    upstream.searchParams.delete("query");
    const result = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: homePublication.query }),
      signal: AbortSignal.timeout(3500),
    });
    if (!result.ok) throw Error("Public catalogue unavailable");
    const body = await result.text();
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    cache(response, 30);
    return response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.setHeader("Cache-Control", "no-store");
    return response.status(503).end();
  }
}

export default async function handler(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") return response.status(405).end();
  response.setHeader("X-Robots-Tag", "noindex");
  if (request.query.catalogue === "1") return sendCatalogue(request, response);

  template ??= Promise.all([
    read("dist-ssr/photography.html"),
    import(pathToFileURL(resolve("dist-ssr/archive.mjs")).href),
    read("dist-ssr/homepage-photos.js"),
  ]).catch(error => {
    template = undefined;
    throw error;
  });
  const [[shell, renderer, photoScript], settings] = await Promise.all([template, loadConfig()]);
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("X-Home-Speed-Mode", "request-time");
  try {
    const result = await fetch(settings.queryUrl, { signal: AbortSignal.timeout(2500) });
    if (!result.ok) throw Error("Cover lookup unavailable");
    const { result: entry } = await result.json();
    const document = renderPhotographyEntry(shell, settings, entry, renderer, photoScript,
      settings.homePublication ? cataloguePath : undefined);
    recentPage = entry?.hero ? { document, expires: Date.now() + 60_000 } : undefined;
    cache(response, 60);
    return response.status(200).send(document);
  } catch {
    response.setHeader("Cache-Control", "no-store");
    return response.status(200).send(recentPage?.expires > Date.now() ? recentPage.document : shell);
  }
}
