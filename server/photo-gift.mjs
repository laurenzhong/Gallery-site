import { randomInt, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { readCatalog } from "./photo-gift-catalog.mjs";
import { preparedPhotos, readArtwork } from "./photo-gift-files.mjs";
import { isGiftEmail, sendGift } from "./photo-gift-mail.mjs";
import { createStore } from "./photo-gift-store.mjs";

const siteOrigins = new Set(["https://www.queenstown.top", "https://queenstown.top"]);
const httpStatus = { invalid: 400, accepted: 200, pending: 202, limited: 429, unavailable: 503, failed: 503 };

function address(req) {
  const { headers } = req;
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers["content-type"] ?? "")
      || Number(headers["content-length"]) > 1024) return;
  // Vercel parses application/json. Do not accept forwarded headers, content,
  // URLs, attachment handles or any other field from the requester.
  try {
    const data = req.body;
    if (typeof data?.email !== "string" || Object.keys(data).length !== 1 ||
        data.email.length > 254 || /[\r\n]/.test(data.email)) return;
    const email = data.email.trim();
    if (isGiftEmail(email)) return email;
  } catch { /* Malformed JSON. */ }
}

function clientNetwork(req) {
  // Only reachable behind the Vercel production proxy, which sets X-Forwarded-For.
  const ip = req.headers["x-forwarded-for"];
  if (typeof ip !== "string") return;
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6 || ip.includes("%")) return;
  const normalized = new URL("http://[" + ip + "]").hostname.slice(1, -1);
  const [left, right = ""] = normalized.split("::");
  const parts = left ? left.split(":") : [];
  const tail = right ? right.split(":") : [];
  return [...parts, ...Array(8 - parts.length - tail.length).fill("0"), ...tail].slice(0, 4).join(":");
}

export function choosePhoto(list, previousId, draw = randomInt) {
  const options = list.length > 1 ? list.filter(p => p.id !== previousId) : list;
  return options.length ? options[draw(options.length)] : undefined;
}

export async function deliver({ email, store, catalog, prepared, artwork, send }) {
  const requestId = randomUUID();
  const hold = await store.reserve(email, requestId);
  if (hold.status !== "reserved") return hold.status;

  let status = "unavailable";
  let outcome = "failed";
  try {
    const photo = choosePhoto(await prepared(await catalog()), hold.previousId);
    if (!photo) return status;
    const files = await artwork(photo);
    if (!files) return status;
    // Check the live publication again after reading the private rendition.
    // Use the latest wording only when the selected image is still the same.
    const current = (await catalog()).find(p => p.id === photo.id && p.url === photo.url);
    if (!current) return status;
    const gate = await store.begin(email, requestId, photo.id);
    if (gate !== "ready") return gate;

    // Persisted as pending *before* contacting Gmail. Even a function crash or
    // lost Redis response must not cause a second automatic delivery.
    outcome = "pending";
    status = "pending";
    const receipt = await send({ to: email, requestId, photo: current, ...files });
    if (receipt === "unauthorized") {
      outcome = "failed";
      status = "unavailable";
      await store.pause();
      console.warn("Photo gifts paused. Renew Gmail authorization.");
    } else if (receipt === "failed" || receipt === "accepted") {
      outcome = receipt;
      status = receipt;
    }
  } catch {
    // Never log submission bodies, addresses, tokens or provider error details.
  } finally {
    try {
      await store.finish(email, requestId, outcome);
    } catch {
      console.warn("Photo gift state needs reconciliation", requestId);
    }
  }
  if (status === "pending") console.warn("Check sent messages for photo gift", requestId);
  return status;
}

export function giftHandler({
  env = process.env, storage = () => createStore({ env }),
  catalog = () => readCatalog({ env }), prepared = items => preparedPhotos(items, { env }),
  artwork = photo => readArtwork(photo, { env }),
  send = message => sendGift({ ...message, env }),
} = {}) {
  // A short per-instance availability cache coalesces bursts of About visits.
  // No recipient state is cached. POST always rechecks the live catalog and gate.
  let available;
  let until = 0;
  function checkReady(store) {
    if (!available || Date.now() >= until) {
      until = Date.now() + 15_000;
      available = Promise.all([store.ready(), catalog().then(prepared)])
        .then(([ready, items]) => ready && items.length > 0)
        .catch(() => false);
    }
    return available;
  }
  return async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const respond = (code, body) => {
      res.statusCode = code;
      res.end(JSON.stringify(body));
    };
    const get = req.method === "GET";
    const unavailable = () => get ? respond(200, { enabled: false }) : respond(503, { status: "unavailable" });
    if (!get && req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return respond(405, { status: "invalid" });
    }
    if (env.VERCEL_ENV !== "production" || env.PHOTO_GIFT_ENABLED !== "1" ||
        !env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN) return unavailable();
    if (get && !siteOrigins.has("https://" + req.headers.host)) return unavailable();
    try {
      const store = storage();
      if (get) {
        return respond(200, { enabled: await checkReady(store) });
      }
      const origin = req.headers.origin;
      if (!siteOrigins.has(origin) || origin !== "https://" + req.headers.host ||
          (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) {
        return respond(403, { status: "invalid" });
      }
      const ip = clientNetwork(req);
      const email = address(req);
      if (!email || !ip) return respond(400, { status: "invalid" });
      const allowed = await store.rate(ip);
      if (allowed && !(await checkReady(store))) return unavailable();
      const status = allowed ? await deliver({ email, store, catalog, prepared, artwork, send }) : "limited";
      if (status === "limited") {
        const untilMidnight = 86400 - ((Math.floor(Date.now() / 1000) + 28800) % 86400);
        res.setHeader("Retry-After", String(allowed ? untilMidnight : 3600));
        if (allowed) until = 0;
      }
      if (status === "unavailable") until = 0;
      return respond(httpStatus[status] ?? 503, { status });
    } catch {
      return unavailable();
    }
  };
}
