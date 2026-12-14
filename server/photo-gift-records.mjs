import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isGiftEmail } from "./photo-gift-mail.mjs";

export const requestPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const photoPattern = /^[A-Za-z0-9_-]{1,128}$/;
export const giftPrefix = "{photo-gift:v1}:";
const summaryKeys = ["records", "pending", "counts"].map(name => giftPrefix + name);
const pageSize = 20;

function rowKey(id) {
  if (typeof id !== "string" || !requestPattern.test(id)) throw new Error("Invalid gift record");
  return giftPrefix + "record:" + id;
}

export function recordKeys(id) {
  return [...summaryKeys, rowKey(id)];
}

// Only the unlinked per-photo counters survive the 90 day window. Each
// ciphertext, digest and photo association has its own absolute expiration.
export const recordFunctions = `
local lifetime = 90 * 86400
local function trim(index, waiting, now)
  redis.call("ZREMRANGEBYSCORE", index, "-inf", now - lifetime)
  redis.call("ZREMRANGEBYSCORE", waiting, "-inf", now - lifetime)
end
local function addRecord(index, waiting, entry, now, id, stamp, photo, digest, box)
  trim(index, waiting, now)
  redis.call("HSET", entry, "time", stamp, "photo", photo, "digest", digest, "box", box, "status", "pending")
  redis.call("EXPIREAT", entry, stamp + lifetime)
  redis.call("ZADD", index, stamp, id)
  redis.call("ZADD", waiting, stamp, id)
  redis.call("EXPIRE", index, lifetime)
  redis.call("EXPIRE", waiting, lifetime)
end
local function settle(index, waiting, counts, entry, id, outcome)
  if redis.call("HGET", entry, "status") ~= "pending" then return end
  redis.call("ZREM", waiting, id)
  if outcome == "accepted" then
    redis.call("HINCRBY", counts, redis.call("HGET", entry, "photo"), 1)
    redis.call("HSET", entry, "status", "accepted")
  else
    redis.call("ZREM", index, id)
    redis.call("DEL", entry)
  end
end`;

const summary = `${recordFunctions}
local index, waiting, counts = unpack(KEYS)
local now = tonumber(redis.call("TIME")[1])
trim(index, waiting, now)
local start = now - ((now + 28800) % 86400)
local total = redis.call("ZCARD", index)
local offset = math.min(tonumber(ARGV[1]) - 1, math.max(0, math.floor((total - 1) / ${pageSize}))) * ${pageSize}
local today = redis.call("ZCOUNT", index, start, "+inf") - redis.call("ZCOUNT", waiting, start, "+inf")
return {total, today, redis.call("ZCARD", waiting), redis.call("HGETALL", counts),
  redis.call("ZREVRANGE", index, offset, offset + ${pageSize - 1})}`;

const details = `
local rows = {}
for i, key in ipairs(KEYS) do
  local row = redis.call("HMGET", key, "digest", "photo", "time", "status", "box")
  if row[1] then rows[#rows+1] = {i, row[1], row[2], row[3], row[4], row[5] or ""} end
end
return rows`;

const flags = `
local result = {}
for i, key in ipairs(KEYS) do result[i] = redis.call("EXISTS", key) end
return result`;

// Check the original record again in case it expired between the two requests.
const change = `
if redis.call("HGET", KEYS[1], "digest") ~= ARGV[1] then return -1 end
if ARGV[2] == "stop" then redis.call("SET", KEYS[2], "1") else redis.call("DEL", KEYS[2]) end
return redis.call("EXISTS", KEYS[2])`;

function decodeKey(value) {
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) throw new Error("Invalid gift record key");
  return key;
}

function aad(id, digest, photo) {
  return Buffer.from("gift-v1/" + id + "/" + digest + "/" + photo);
}

function mask(email) {
  const [name, domain] = email.split("@");
  return name[0] + "***@" + domain[0] + "***" + domain.slice(domain.lastIndexOf("."));
}

export function giftRecords({ command, secret, recipient }) {
  const key = decodeKey(secret);
  const evaluate = (script, keys, ...args) => command("EVAL", script, keys.length, ...keys, ...args);

  function encrypt(email, id, digest, photo) {
    if (!key) return "";
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(aad(id, digest, photo));
    const ciphertext = Buffer.concat([cipher.update(email, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
  }

  function decrypt(row) {
    if (!row.box) return null; // A pre-upgrade receipt never contained an address.
    try {
      const bytes = Buffer.from(row.box, "base64url");
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(aad(row.id, row.digest, row.photoId));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const email = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
      if (isGiftEmail(email) && recipient(email) === row.digest) return email;
    } catch { /* Never expose addresses, raw ciphertext or crypto errors. */ }
    throw new Error("Cannot authenticate gift record");
  }

  async function load(ids) {
    if (!ids.length) return [];
    const data = await evaluate(details, ids.map(rowKey));
    return data.map(([i, digest, photoId, stamp, status, box]) => {
      const id = ids[i - 1];
      const time = Number(stamp);
      if (!id || !digestPattern.test(digest) || !photoPattern.test(photoId) || !Number.isSafeInteger(time)
          || !["accepted", "pending"].includes(status)) throw new Error("Invalid gift record");
      return { id, digest, photoId, time, status, box };
    });
  }

  async function listRecords(page = 1) {
    if (!Number.isSafeInteger(page) || page < 1) throw new Error("Invalid page");
    const [totalRows, today, pending, raw, ids] = await evaluate(summary, summaryKeys, page);
    const photos = [];
    for (let i = 0; i < raw.length; i += 2) {
      const count = Number(raw[i + 1]);
      if (!photoPattern.test(raw[i]) || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid totals");
      photos.push({ photoId: raw[i], count });
    }
    const total = photos.reduce((sum, photo) => sum + photo.count, 0);
    const pages = Math.max(1, Math.ceil(totalRows / pageSize));
    const records = await load(ids);
    const stopped = records.length ? await evaluate(flags, records.map(r => giftPrefix + "stop:" + r.digest)) : [];
    const rows = records.map((row, i) => {
      const { id, photoId, time, status } = row;
      const email = decrypt(row);
      return { id, photoId, time, status, hasEmail: !!email, maskedEmail: email ? mask(email) : "", suppressed: stopped[i] === 1 };
    });
    return { stats: { total, today, pending, photos }, page: Math.min(page, pages), pages, totalRows, rows };
  }

  async function revealRecord(id) {
    const [row] = await load([id]);
    return row ? decrypt(row) : null;
  }

  async function suppressRecord(id, stop) {
    if (typeof stop !== "boolean") throw new Error("Invalid suppression");
    const [row] = await load([id]);
    if (!row) return null;
    const result = await evaluate(change, [rowKey(id), giftPrefix + "stop:" + row.digest], row.digest, stop ? "stop" : "allow");
    return result === -1 ? null : result === 1;
  }

  return { encrypt, listRecords, revealRecord, suppressRecord };
}
