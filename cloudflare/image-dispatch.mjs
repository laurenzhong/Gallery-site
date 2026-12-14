import { publicationResponse, recordPublication } from "./gallery-update.mjs";
export { GalleryUpdate } from "./gallery-update.mjs";

const workflow = "https://api.github.com/repos/laurenzhong/Gallery-site/actions/workflows/publish-gallery-images.yml";
const encoder = new TextEncoder();

async function signed(request, secret) {
  const header = request.headers.get("sanity-webhook-signature") ?? "";
  const match = /^t=(\d{13}),v1=([\w-]{43})$/.exec(header);
  if (!match || Math.abs(Date.now() - Number(match[1])) > 5 * 60_000) return false;
  // Sanity signs the exact request bytes, including whitespace.
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = Uint8Array.from(atob(match[2].replace(/-/g, "+").replace(/_/g, "/") + "="),
    character => character.charCodeAt(0));
  const body = await request.text();
  if (!await crypto.subtle.verify("HMAC", key, mac, encoder.encode(match[1] + "." + body))) return false;
  try {
    return { event: JSON.parse(body), signedAt: Number(match[1]) };
  } catch {
    return false;
  }
}

async function github(token, path, options = {}) {
  const result = await fetch(workflow + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "queenstown-image-dispatch",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    // Workers supports manual redirects. Reject 3xx below without forwarding credentials.
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  if (!result.ok) throw new Error("GitHub Actions HTTP " + result.status);
  return result;
}

async function dispatch(token, source) {
  const result = await github(token, "/dispatches", {
    method: "POST",
    body: JSON.stringify({ ref: "master", inputs: { source, refresh_site: source === "sanity" } }),
  });
  await result.body?.cancel();
  console.log("Image workflow accepted", source);
}

export default {
  async scheduled(_controller, env) {
    if (!env.GALLERY_ACTIONS_TOKEN) throw new Error("Missing GitHub Actions credential");
    // Never replace a pending CMS refresh with a periodic no-change check.
    const response = await github(env.GALLERY_ACTIONS_TOKEN, "/runs?branch=master&per_page=10");
    const { workflow_runs: runs } = await response.json();
    if (runs.some(run => run.status !== "completed")) {
      console.log("Image publish already queued or running");
      return;
    }
    await dispatch(env.GALLERY_ACTIONS_TOKEN, "cloudflare");
  },

  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/gallery-update.json" && ["GET", "HEAD"].includes(request.method)) return publicationResponse(env);
    if (path !== "/sanity") return new Response(null, { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if (!env.SANITY_WEBHOOK_SECRET || !env.GALLERY_ACTIONS_TOKEN) return new Response(null, { status: 503 });
    const verified = await signed(request, env.SANITY_WEBHOOK_SECRET);
    if (!verified) return new Response(null, { status: 401 });
    try {
      // A transient error reading the date must not prevent the normal refresh.
      const results = await Promise.allSettled([
        dispatch(env.GALLERY_ACTIONS_TOKEN, "sanity"),
        recordPublication(env, verified.event, verified.signedAt, request.headers.get("sanity-transaction-time")),
      ]);
      for (const result of results) if (result.status === "rejected") throw result.reason;
      return new Response(null, { status: 202 });
    } catch (error) {
      console.error("Image dispatch failed", error.message);
      return new Response(null, { status: 503 });
    }
  },
};
