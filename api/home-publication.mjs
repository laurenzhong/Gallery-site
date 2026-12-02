import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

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
    // Sanity's query duration can change on every read of the same publication.
    // Keep the original response intact and validate the public data and sync tags.
    const publication = JSON.parse(body);
    delete publication.ms;
    // The CDN also returns the same dependency tags in different orders.
    if (Array.isArray(publication.syncTags)) publication.syncTags.sort();
    const digest = createHash("sha256").update(JSON.stringify(publication)).digest("base64url");
    const tag = '"' + digest + '"';
    response.setHeader("ETag", "W/" + tag);
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=30, stale-while-revalidate=30");
    const validators = request.headers?.["if-none-match"];
    if (typeof validators === "string" && (validators.trim() === "*" ||
        validators.split(",").some(value => value.trim().replace(/^W\//, "") === tag))) {
      response.status(304).end();
    } else {
      response.end(request.method === "HEAD" ? undefined : body);
    }
  } catch {
    response.setHeader("Cache-Control", "no-store");
    response.status(503).end();
  }
}
