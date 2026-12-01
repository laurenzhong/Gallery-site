import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

let source;
export default async function handler(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") return response.status(405).end();
  try {
    source ??= readFile(resolve("dist/photography-entry.json"), "utf8")
      .then(text => JSON.parse(text).homePublication)
      .catch(error => { source = undefined; throw error; });
    const { query, url } = await source;
    const upstream = new URL(url);
    upstream.searchParams.delete("query");
    const result = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(3500),
    });
    if (!result.ok) throw Error("Public catalogue unavailable");
    const body = await result.text();
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    response.setHeader("Cache-Control", "no-store");
    response.status(503).end();
  }
}
