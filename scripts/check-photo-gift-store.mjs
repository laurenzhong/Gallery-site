import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createStore } from "../server/photo-gift-store.mjs";

// Explicitly configured test database only. Exercise the production Lua verbatim
// while replacing each declared Redis key with a fresh per-run namespace.
export async function checkGiftStore({ env, fetchImpl }) {
  const url = env.PHOTO_GIFT_TEST_REDIS_REST_URL;
  const token = env.PHOTO_GIFT_TEST_REDIS_REST_TOKEN;
  const prefix = "{photo-gift:check:" + randomUUID() + "}:";
  const touched = new Set();
  const store = createStore({
    env: {
      UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token,
      PHOTO_GIFT_HMAC_KEY: randomBytes(32).toString("hex"),
      PHOTO_GIFT_RECORD_KEY: randomBytes(32).toString("base64"),
    },
    fetchImpl(endpoint, options) {
      const cmd = JSON.parse(options.body);
      assert.ok(!options.body.includes("@example.invalid"));
      const script = cmd[0] === "EVAL";
      assert.ok(script || cmd[0] === "SET" || cmd[0] === "DEL");
      const start = script ? 3 : 1;
      const count = script ? cmd[2] : 1;
      for (let i = start; i < start + count; i++) {
        assert.ok(cmd[i].startsWith("{photo-gift:v1}:"));
        cmd[i] = cmd[i].replace("{photo-gift:v1}:", prefix);
        touched.add(cmd[i]);
      }
      if (cmd[0] === "SET") cmd.push("EX", 300);
      // Aggregate counters and the stop list are intentionally permanent
      // in normal operation. Set a safety TTL even if this test is interrupted.
      if (script && cmd.slice(start, start + count).some(k => k.endsWith(":counts") || k.includes(":stop:"))) {
        const positions = cmd.slice(start, start + count).flatMap((k, i) =>
          k.endsWith(":counts") || k.includes(":stop:") ? [i + 1] : []);
        cmd[1] = "local function probe()\n" + cmd[1] + "\nend\nlocal reply = probe()\n" +
          positions.map(i => 'redis.call("EXPIRE", KEYS[' + i + '], 300)').join("\n") + "\nreturn reply";
      }
      return fetchImpl(endpoint, { ...options, body: JSON.stringify(cmd) });
    },
  });

  async function probe(op, key, ...values) {
    assert.ok(key.startsWith(prefix) && touched.has(key));
    const response = await fetchImpl(url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify([op, key, ...values]),
    });
    const data = await response.json();
    assert.ok(response.ok && !data.error && data.result != null);
    return data.result;
  }

  const email = "check@example.invalid";
  const stopped = "stop@example.invalid";
  try {
    assert.equal(await store.ready(), true);
    await store.suppress(stopped, true);
    await store.pause();
    assert.equal(await store.ready(), false);
    assert.equal((await store.reserve(stopped, randomUUID())).status, "unavailable");
    await store.resume();
    assert.equal((await store.reserve(stopped, randomUUID())).status, "accepted");
    const rates = await Promise.all(Array.from({ length: 6 }, () => store.rate("192.0.2.1")));
    assert.equal(rates.filter(Boolean).length, 5);

    const requests = [randomUUID(), randomUUID()];
    const holds = await Promise.all(requests.map(id => store.reserve(email, id)));
    const winner = holds.findIndex(hold => hold.status === "reserved");
    assert.ok(winner >= 0 && holds[1 - winner].status === "pending");
    assert.equal(await store.begin(email, requests[winner], "sample"), "ready");
    const pending = await store.listRecords(1);
    assert.equal(pending.stats.total, 0);
    assert.equal(pending.stats.pending, 1);
    assert.equal(pending.rows[0].status, "pending");
    assert.equal(pending.rows[0].hasEmail, true);
    assert.ok(!JSON.stringify(pending).includes(email));
    assert.equal(await store.revealRecord(requests[winner]), email);
    await store.finish(email, requests[1 - winner], "failed");
    assert.equal((await store.inspect(email)).status, "pending");
    await store.finish(email, requests[winner], "accepted");
    assert.equal((await store.reserve(email, randomUUID())).status, "accepted");
    const accepted = await store.inspect(email);
    assert.equal(accepted.requestId, requests[winner]);
    assert.equal(accepted.status, "accepted");
    await store.finish(email, requests[winner], "accepted");
    const list = await store.listRecords(1);
    assert.equal(list.stats.total, 1);
    assert.equal(list.stats.pending, 0);
    assert.deepEqual(list.stats.photos, [{ photoId: "sample", count: 1 }]);
    assert.equal(list.rows[0].status, "accepted");
    assert.equal(await store.suppressRecord(requests[winner], true), true);
    assert.equal((await store.inspect(email)).suppressed, true);
    assert.equal(await store.suppressRecord(requests[winner], false), false);
    assert.equal((await store.inspect(email)).suppressed, false);
    const history = [...touched].filter(key => key.startsWith(prefix + "last:"));
    const ttls = await Promise.all(history.map(key => probe("TTL", key)));
    assert.equal(ttls.filter(ttl => ttl > 89 * 86400 && ttl <= 90 * 86400).length, 1);

    const pair = ["one@example.invalid", "two@example.invalid"].map(address => ({ address, id: randomUUID() }));
    for (const { address, id } of pair) assert.equal((await store.reserve(address, id)).status, "reserved");
    await probe("SET", prefix + "daily", "29", "EX", 300);
    const results = await Promise.all(pair.map(({ address, id }) => store.begin(address, id, "sample")));
    assert.deepEqual([...results].sort(), ["limited", "ready"]);
    assert.equal(await store.ready(), false);
    for (const [i, { address }] of pair.entries()) {
      assert.equal((await store.inspect(address)).status, results[i] === "ready" ? "pending" : "empty");
    }
    for (const address of [email, stopped, ...pair.map(p => p.address), "new@example.invalid"]) {
      assert.equal((await store.reserve(address, randomUUID())).status, "limited");
    }
  } finally {
    // SETs already have a TTL, as do the Lua writes. Shorten them after checking retention.
    await Promise.all([...touched].map(key => probe("EXPIRE", key, 60)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== "--check-isolated") {
    console.error("仅限隔离测试库。明确运行检查时加 --check-isolated，并提供 PHOTO_GIFT_TEST_REDIS_REST_URL 和 PHOTO_GIFT_TEST_REDIS_REST_TOKEN。");
    process.exitCode = 1;
  } else {
    try {
      await checkGiftStore({ env: process.env, fetchImpl: fetch });
      console.log("隔离 Redis 测试通过，未发送邮件。");
    } catch {
      console.error("隔离 Redis 测试未通过，请检查测试库配置、脚本权限与读写一致性。");
      process.exitCode = 1;
    }
  }
}
