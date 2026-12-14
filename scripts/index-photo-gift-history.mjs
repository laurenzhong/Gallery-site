// One-time upgrade. Never reconstruct addresses, request Gmail access, alter
// delivery holds or manufacture a new 90-day lifetime for earlier messages.
import { createGiftCommand } from "../server/photo-gift-store.mjs";
import { giftPrefix, recordFunctions, recordKeys, requestPattern } from "../server/photo-gift-records.mjs";

const indexPrevious = `${recordFunctions}
local source, index, waiting, counts, entry = unpack(KEYS)
local id, digest, status = unpack(ARGV)
local row = redis.call("HMGET", source, "id", "time", "photo")
local now = tonumber(redis.call("TIME")[1])
local stamp = tonumber(row[2])
if row[1] ~= id or not row[3] or not stamp or stamp <= now - lifetime or stamp > now then return 0 end
local existing = redis.call("HGET", entry, "status")
if existing then return 0 end
addRecord(index, waiting, entry, now, id, stamp, row[3], digest, "")
if status == "accepted" then settle(index, waiting, counts, entry, id, status) end
return 1`;

export async function indexHistory({ env = process.env, fetchImpl = fetch, apply = false } = {}) {
  const command = createGiftCommand({ env, fetchImpl });
  const found = new Set();
  let indexed = 0;
  for (const name of ["last", "active"]) {
    const start = giftPrefix + name + ":";
    let cursor = "0";
    const keys = new Set();
    do {
      const page = await command("SCAN", cursor, "MATCH", start + "*", "COUNT", 100);
      if (!Array.isArray(page) || !/^\d+$/.test(page[0]) || !Array.isArray(page[1])) throw new Error("Scan failed");
      cursor = String(page[0]);
      for (const key of page[1]) {
        if (key.startsWith(start) && /^[a-f0-9]{64}$/.test(key.slice(start.length))) keys.add(key);
      }
    } while (cursor !== "0");
    for (const key of keys) {
      const [id, photo] = await command("HMGET", key, "id", "photo");
      if (!requestPattern.test(id) || !photo || !/^[A-Za-z0-9_-]{1,128}$/.test(photo)) continue;
      found.add(id);
      if (!apply) continue;
      const targets = [key, ...recordKeys(id)];
      indexed += await command("EVAL", indexPrevious, targets.length, ...targets,
        id, key.slice(start.length), name === "last" ? "accepted" : "pending");
    }
  }
  return { found: found.size, indexed };
}

if (import.meta.main) {
  try {
    const mode = process.argv[2];
    if (process.argv.length !== 3 || !["--check", "--apply"].includes(mode)) throw new Error();
    const result = await indexHistory({ apply: mode === "--apply" });
    console.log("可核对的赠礼记录", result.found, "本次新增", result.indexed);
  } catch {
    console.error("核对未完成。请检查 Redis 配置，并指定 --check 或 --apply。");
    process.exitCode = 1;
  }
}
