import { createHmac, randomUUID } from "node:crypto";
import { isGiftEmail } from "./photo-gift-mail.mjs";
import { giftPrefix as prefix, giftRecords, recordFunctions, recordKeys, requestPattern } from "./photo-gift-records.mjs";

// All keys participating in an EVAL share one Redis cluster slot.
const paused = prefix + "paused";
const daily = prefix + "daily";

const rateLimit = `
local now = tonumber(redis.call("TIME")[1])
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", now - 3600)
if redis.call("ZCARD", KEYS[1]) >= 5 then return 0 end
redis.call("ZADD", KEYS[1], now, ARGV[1])
redis.call("EXPIRE", KEYS[1], 3600)
return 1`;

// Keep the public availability probe and both delivery gates on the same rule.
const availability = `
local function closed(pause, daily)
  if redis.call("EXISTS", pause) == 1 then return "unavailable" end
  if tonumber(redis.call("GET", daily) or "0") >= 30 then return "limited" end
end`;

const readiness = `${availability}
return closed(KEYS[1], KEYS[2]) and 0 or 1`;

// A short reservation never overwrites the previous successful delivery.
// Only begin can promote it to a durable pending record, before the Gmail POST.
const delivery = `${availability}
${recordFunctions}
local pause, stop, active, last, daily, index, waiting, counts, entry = unpack(KEYS)
local action, id, value, digest, box = unpack(ARGV)
local gate = (action == "reserve" or action == "begin") and closed(pause, daily)
if action == "reserve" and gate then return {gate} end
local now = tonumber(redis.call("TIME")[1])
local owner = redis.call("HGET", active, "id")
local pending = owner and redis.call("HEXISTS", active, "photo") == 1
if action == "inspect" then
  local key = owner and active or last
  local row = redis.call("HMGET", key, "id", "time", "photo")
  local state = owner and (pending and "pending" or "reserved") or (row[1] and "accepted" or "empty")
  return {state, row[1] or "", row[2] or "", row[3] or "", redis.call("EXISTS", stop)}
end
if action == "finish" then
  if owner ~= id then return 0 end
  if pending then settle(index, waiting, counts, entry, id, value) end
  if value == "failed" then redis.call("DEL", active)
  elseif value == "accepted" and pending then redis.call("RENAME", active, last) end
  return 1
end
local blocked = redis.call("EXISTS", stop) == 1
if action == "reserve" then
  if blocked then return {"accepted"} end
  if owner then return {"pending"} end
  local previous = redis.call("HMGET", last, "id", "time", "photo")
  if previous[1] and (previous[1] == id or now - tonumber(previous[2]) < 30 * 86400) then
    return {"accepted"}
  end
  redis.call("HSET", active, "id", id, "time", now)
  redis.call("EXPIRE", active, 120)
  return {"reserved", previous[3] or ""}
end
if action ~= "begin" or owner ~= id or pending then return "unavailable" end
if gate or blocked then
  redis.call("DEL", active)
  return gate or "accepted"
end
-- UTC+8, including the entire final second before Shanghai midnight.
redis.call("INCR", daily)
redis.call("EXPIREAT", daily, now + 86400 - ((now + 28800) % 86400))
redis.call("HSET", active, "time", now, "photo", value)
redis.call("EXPIRE", active, 90 * 86400)
if box and box ~= "" then addRecord(index, waiting, entry, now, id, now, value, digest, box) end
return "ready"`;

function canonical(email) {
  const address = email.trim().toLowerCase();
  if (!isGiftEmail(address)) throw new Error("Invalid photo gift address");
  const [local, domain] = address.split("@");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? local.split("+")[0].replaceAll(".", "") + "@gmail.com" : address;
}

export function createGiftCommand({ env = process.env, fetchImpl = fetch } = {}) {
  const upstash = env.UPSTASH_REDIS_REST_URL || env.UPSTASH_REDIS_REST_TOKEN;
  const url = upstash ? env.UPSTASH_REDIS_REST_URL : env.KV_REST_API_URL;
  const token = upstash ? env.UPSTASH_REDIS_REST_TOKEN : env.KV_REST_API_TOKEN;
  if (!token || !/^[!-~]+$/.test(token) ||
      !URL.canParse(url) || !url.startsWith("https://") || new URL(url).origin !== url.replace(/\/$/, "")) {
    throw new Error("Photo gift storage is not configured");
  }
  return async function command(...body) {
    try {
      const response = await fetchImpl(url, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000),
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        const data = await response.json();
        if (!data.error && data.result != null) return data.result;
      }
    } catch { /* Do not include provider errors, request details or credentials. */ }
    throw new Error("Photo gift storage unavailable");
  };
}

export function createStore({ env = process.env, fetchImpl = fetch } = {}) {
  const secret = env.PHOTO_GIFT_HMAC_KEY;
  if (!secret || Buffer.byteLength(secret.trim()) < 32) throw new Error("Photo gift storage is not configured");
  const command = createGiftCommand({ env, fetchImpl });
  const digest = (type, value) => createHmac("sha256", secret).update(type + "\0" + value).digest("hex");
  const recipient = email => digest("email", canonical(email));
  const stopKey = hash => prefix + "stop:" + hash;
  const { encrypt, listRecords, revealRecord, suppressRecord } = giftRecords({
    command, secret: env.PHOTO_GIFT_RECORD_KEY, recipient,
  });

  function run(action, email, requestId = "", value = "") {
    if (action !== "inspect" && !requestPattern.test(requestId)) throw new Error("Invalid photo gift request");
    const hash = recipient(email);
    const keys = [paused, stopKey(hash), prefix + "active:" + hash, prefix + "last:" + hash, daily];
    if (action === "begin" || action === "finish") keys.push(...recordKeys(requestId));
    const args = [action, requestId, value];
    if (action === "begin") args.push(hash, encrypt(email.trim(), requestId, hash, value));
    return command("EVAL", delivery, keys.length, ...keys, ...args);
  }

  return {
    listRecords, revealRecord, suppressRecord,
    async ready() { return await command("EVAL", readiness, 2, paused, daily) === 1; },
    async rate(ip) {
      return await command("EVAL", rateLimit, 1, prefix + "ip:" + digest("ip", ip), randomUUID()) === 1;
    },
    async reserve(email, requestId) {
      const [status, previousId] = await run("reserve", email, requestId);
      return previousId ? { status, previousId } : { status };
    },
    async begin(email, requestId, photoId) {
      if (typeof photoId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(photoId)) throw new Error("Invalid photo gift ID");
      return run("begin", email, requestId, photoId);
    },
    async finish(email, requestId, outcome) {
      // begin already persisted pending. No extra write is needed on an ambiguous result.
      if (outcome === "pending") return;
      if (outcome !== "accepted" && outcome !== "failed") throw new Error("Invalid photo gift outcome");
      await run("finish", email, requestId, outcome);
    },
    async pause() { await command("SET", paused, "1"); },
    async resume() { await command("DEL", paused); },
    async suppress(email, stop) {
      const key = stopKey(recipient(email));
      if (stop === true) await command("SET", key, "1");
      else if (stop === false) await command("DEL", key);
      else throw new Error("Invalid suppression state");
    },
    async inspect(email) {
      const [status, requestId, time, photoId, stopped] = await run("inspect", email);
      return { status, suppressed: stopped === 1, ...(requestId && { requestId, time: Number(time) }),
        ...(photoId && { photoId }) };
    },
  };
}
