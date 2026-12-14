import { readCatalog } from "./photo-gift-catalog.mjs";
import { isGiftEmail } from "./photo-gift-mail.mjs";
import { requestPattern } from "./photo-gift-records.mjs";
import { createStore } from "./photo-gift-store.mjs";

const origins = new Set(["https://www.queenstown.top", "https://queenstown.top"]);
const denied = "仅限站主本人使用。";

function parseRequest(req) {
  try {
    const data = req.body;
    if (!data || typeof data !== "object" || Array.isArray(data) ||
        Object.keys(data).length !== 2 || !Object.hasOwn(data, "action")) return;
    const { action, id, page } = data;
    if (action === "list" && Object.hasOwn(data, "page") && Number.isSafeInteger(page) && page > 0) {
      return { action, page };
    }
    if (["reveal", "stop", "allow"].includes(action) && Object.hasOwn(data, "id") &&
        typeof id === "string" && requestPattern.test(id)) return { action, id };
  } catch { /* Vercel can reject malformed JSON when accessing req.body. */ }
}

// Verify the Studio session against this project's API on every request.
// A server credential must never substitute for the caller's identity.
async function verifyOwner(env, header, fetchImpl) {
  const project = env.SANITY_STUDIO_PROJECT_ID || env.VITE_SANITY_PROJECT_ID;
  const owner = env.PHOTO_GIFT_OWNER_ID;
  if (typeof project !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(project) ||
      typeof owner !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(owner)) return 503;
  const token = typeof header === "string" && header.length <= 8199 && /^Bearer ([a-zA-Z0-9._~+/-]+=*)$/.exec(header)?.[1];
  if (!token || token.startsWith("gd1_") || token === env.SANITY_WRITE_TOKEN || token === env.SANITY_AUTH_TOKEN) return 401;

  const response = await fetchImpl("https://" + project + ".api.sanity.io/v2025-02-19/users/me", {
    headers: { Authorization: header },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401 || response.status === 403) return response.status;
  if (!response.ok) return 503;
  const user = await response.json();
  if (user?.id !== owner || user.isRobot || user.isServiceAccount || user.isBot ||
      [user.provider, user.type].some(value => /^(?:robot|bot|service(?:[-_ ]?account)?|machine)$/i.test(value)) ||
      !Array.isArray(user.roles) || !user.roles.some(role => role?.name === "administrator")) return 403;
  return 200;
}

async function listRecords(store, page, catalog) {
  // Withdrawn works and temporary CMS outages must not hide past requests.
  const [data, current] = await Promise.all([store.listRecords(page), Promise.resolve().then(catalog).catch(() => [])]);
  const titles = new Map(current.map(({ id, title }) => [id, title]));
  const counts = new Map(data.stats.photos.map(({ photoId, count }) => [photoId, count]));
  for (const id of titles.keys()) if (!counts.has(id)) counts.set(id, 0);
  const photos = Array.from(counts, ([photoId, count]) => ({ photoId, count, title: titles.get(photoId) || photoId }));

  // Explicit projection keeps any private fields added by storage out of the list.
  const { total, today, pending } = data.stats;
  const rows = data.rows.map(({ id, maskedEmail, photoId, time, status, suppressed, hasEmail }) => ({
    id, maskedEmail, photoId, time, status, suppressed, hasEmail, title: titles.get(photoId) || photoId,
  }));
  return { stats: { total, today, pending, photos }, page: data.page, pages: data.pages, totalRows: data.totalRows, rows };
}

export function giftRecordsHandler({
  env = process.env, fetchImpl = fetch, storage = () => createStore({ env }),
  catalog = () => readCatalog({ env }),
} = {}) {
  return async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    function respond(code, body) {
      res.statusCode = code;
      res.end(JSON.stringify(body));
    }
    const invalid = () => respond(400, { error: "赠礼记录请求无效。" });
    const unavailable = () => respond(503, { error: "暂时无法访问赠礼记录，请稍后重试。" });
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return respond(405, { error: "仅允许 POST 请求。" });
    }
    // A paused mailer must not block the owner from honoring opt-out requests.
    if (env.VERCEL_ENV !== "production") return unavailable();
    const { headers } = req;
    if (!origins.has(headers.origin) || headers.origin !== "https://" + headers.host ||
        (headers["sec-fetch-site"] !== undefined && headers["sec-fetch-site"] !== "same-origin")) {
      return respond(403, { error: denied });
    }
    const length = headers["content-length"];
    if (req.url?.includes("?") || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(headers["content-type"] ?? "") ||
        (length !== undefined && (!/^\d+$/.test(length) || Number(length) > 1024))) return invalid();
    const input = parseRequest(req);
    if (!input) return invalid();

    try {
      const status = await verifyOwner(env, headers.authorization, fetchImpl);
      if (status === 401) return respond(401, { error: "请重新登录 CMS。" });
      if (status === 403) return respond(403, { error: denied });
      if (status !== 200) return unavailable();

      const store = storage();
      if (input.action === "list") return respond(200, await listRecords(store, input.page, catalog));
      const reveal = input.action === "reveal";
      const value = reveal ? await store.revealRecord(input.id) : await store.suppressRecord(input.id, input.action === "stop");
      if (value == null) return respond(404, { error: "记录已过期或不可用。" });
      if (reveal ? !isGiftEmail(value) : typeof value !== "boolean") return unavailable();
      return respond(200, reveal ? { email: value } : { suppressed: value });
    } catch {
      // Never return or log provider errors, which can contain tokens and addresses.
      return unavailable();
    }
  };
}
