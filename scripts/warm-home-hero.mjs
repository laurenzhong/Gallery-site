#!/usr/bin/env node
/**
 * Warm the homepage hero through the CDN after a deployment.
 *
 * Vercel gives every published build new content-hashed cover files, so the
 * first visitor after a deploy pays the CDN pull from origin. This script
 * reads the live homepage, finds the hero preload candidates, requests each
 * one twice, and reports the edge-cache state and time to first byte.
 *
 * Usage:
 *   node scripts/warm-home-hero.mjs [homepage-url] [--href-only] [--dry-run]
 */

const args = process.argv.slice(2);
const homepage = args.find((arg) => !arg.startsWith("--")) ?? "https://www.queenstown.top/";
const hrefOnly = args.includes("--href-only");
const dryRun = args.includes("--dry-run");
const concurrencyArg = args.find((arg) => arg.startsWith("--concurrency="));
const concurrency = Math.max(1, Number(concurrencyArg?.split("=")[1]) || 4);
const timeout = 30000;

function preloadImages(html, base) {
  const urls = new Set();
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attributes = new Map();
    for (const match of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*"([^"]*)"/g)) {
      attributes.set(match[1].toLowerCase(), match[2].replaceAll("&amp;", "&"));
    }
    if ((attributes.get("rel") ?? "").toLowerCase() !== "preload") continue;
    if ((attributes.get("as") ?? "").toLowerCase() !== "image") continue;
    const candidates = [];
    if (attributes.get("href")) candidates.push(attributes.get("href"));
    if (!hrefOnly && attributes.get("imagesrcset")) {
      for (const entry of attributes.get("imagesrcset").split(",")) {
        const url = entry.trim().split(/\s+/)[0];
        if (url) candidates.push(url);
      }
    }
    for (const candidate of candidates) {
      try {
        const url = new URL(candidate, base);
        if (url.protocol === "http:" || url.protocol === "https:") urls.add(url.href);
      } catch {
        // Ignore malformed candidates in generated markup.
      }
    }
  }
  return [...urls];
}

async function requestImage(url) {
  const started = performance.now();
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeout),
    headers: {
      accept: "image/avif,image/webp,image/*,*/*;q=0.8",
      "user-agent": "gallery-home-hero-warm/1.0",
    },
  });
  const headersAt = performance.now();
  const body = Buffer.from(await response.arrayBuffer());
  const completedAt = performance.now();
  return {
    status: response.status,
    contentType: response.headers.get("content-type") ?? "",
    bytes: body.byteLength,
    ttfb: Math.round(headersAt - started),
    total: Math.round(completedAt - started),
    edge: response.headers.get("cdn-cache") ?? response.headers.get("x-vercel-cache") ?? "",
    age: response.headers.get("age") ?? "",
  };
}

async function warm(url) {
  const [first, second] = [await requestImage(url), await requestImage(url)];
  const failed = [first, second].find((response) =>
    response.status !== 200 || !response.contentType.startsWith("image/") || response.bytes === 0);
  return { url, first, second, failed: Boolean(failed) };
}

function describe(result) {
  const { first, second } = result;
  const edge = `${first.edge || "?"} -> ${second.edge || "?"}`;
  return `  ${first.contentType.padEnd(18)} ${String(first.bytes).padStart(8)} B  ` +
    `TTFB ${String(first.ttfb).padStart(4)} -> ${String(second.ttfb).padStart(4)} ms  ${edge}`;
}

const htmlResponse = await fetch(homepage, {
  redirect: "follow",
  signal: AbortSignal.timeout(timeout),
  headers: { accept: "text/html", "user-agent": "gallery-home-hero-warm/1.0" },
});
const html = await htmlResponse.text();
if (!htmlResponse.ok) {
  console.error(`Homepage HTTP ${htmlResponse.status}: ${homepage}`);
  process.exit(1);
}

const urls = preloadImages(html, new URL(homepage, htmlResponse.url || homepage)).map((url) => new URL(url));
const hosts = [...new Set(urls.map((url) => url.host))];
console.log(`Homepage: ${homepage} (HTTP ${htmlResponse.status}, ${Buffer.byteLength(html)} B)`);
console.log(`Hero candidates: ${urls.length}${hrefOnly ? " (preload href only)" : ""} across ${hosts.join(", ") || "no hosts"}`);
if (!urls.length) {
  console.error("No hero image preloads found in the homepage HTML.");
  process.exit(1);
}
if (dryRun) {
  for (const url of urls) console.log(`  ${url.href}`);
  process.exit(0);
}

const results = [];
let cursor = 0;
async function worker() {
  while (cursor < urls.length) {
    const url = urls[cursor++].href;
    try {
      const result = await warm(url);
      results.push(result);
      console.log(describe(result));
    } catch (error) {
      results.push({ url, failed: true, error: error.message });
      console.log(`  FAIL ${url}: ${error.message}`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));

const failures = results.filter((result) => result.failed);
const endedCold = results.filter((result) => result.second && result.second.edge && !/hit/i.test(result.second.edge));
console.log(JSON.stringify({
  homepage,
  candidates: urls.length,
  hosts,
  warmed: results.length - failures.length,
  failures: failures.map((result) => ({ url: result.url, error: result.error ?? `HTTP ${result.first?.status}` })),
  secondPassNotHit: endedCold.map((result) => ({ url: result.url, edge: result.second.edge })),
}, null, 2));
if (failures.length) process.exitCode = 1;
