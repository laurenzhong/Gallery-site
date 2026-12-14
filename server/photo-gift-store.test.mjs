import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createStore } from "./photo-gift-store.mjs";
import { checkGiftStore } from "../scripts/check-photo-gift-store.mjs";

const env = {
  UPSTASH_REDIS_REST_URL: "https://photos.example.invalid",
  UPSTASH_REDIS_REST_TOKEN: "test-credential",
  PHOTO_GIFT_HMAC_KEY: "fixture-".repeat(5),
};
const email = "visitor@example.org";
const id = randomUUID();

function fixture(...results) {
  const calls = [];
  const store = createStore({ env, fetchImpl: async (url, options) => {
    assert.equal(url, env.UPSTASH_REDIS_REST_URL);
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, "Bearer " + env.UPSTASH_REDIS_REST_TOKEN);
    assert.doesNotMatch(options.body, /@|203\.0\.113\.5|visitor|test-credential|fixture-/i);
    calls.push(JSON.parse(options.body));
    return Response.json({ result: results.shift() });
  } });
  return { calls, store };
}

test("require a complete HTTPS credential pair and a dedicated HMAC secret", () => {
  for (const url of ["http://example.org", "https://name:password@example.org", "https://example.org/?token=x", ""]) {
    assert.throws(() => createStore({ env: { ...env, UPSTASH_REDIS_REST_URL: url } }), /not configured/);
  }
  assert.throws(() => createStore({ env: { ...env, PHOTO_GIFT_HMAC_KEY: "short" } }), /not configured/);
  assert.throws(() => createStore({ env: { ...env, UPSTASH_REDIS_REST_TOKEN: "", KV_REST_API_TOKEN: "other" } }));
  assert.doesNotThrow(() => createStore({ env: {
    KV_REST_API_URL: env.UPSTASH_REDIS_REST_URL, KV_REST_API_TOKEN: "other", PHOTO_GIFT_HMAC_KEY: env.PHOTO_GIFT_HMAC_KEY,
  } }));
});

test("rate and suppression only transmit typed digests, Gmail aliases share the same stop key", async () => {
  const { store, calls } = fixture(1, 0, "OK", 1, "OK", 1);
  assert.equal(await store.rate("203.0.113.5"), true);
  assert.equal(await store.rate("203.0.113.5"), false);
  assert.match(calls[0][3], /:ip:[0-9a-f]{64}$/);
  assert.equal(calls[0][3], calls[1][3]);
  assert.notEqual(calls[0][4], calls[1][4]);
  await store.suppress(" Vis.ItoR+tag@googlemail.com ", true);
  await store.suppress("visitor@gmail.com", false);
  await store.suppress("vis.itor+tag@example.org", true);
  await store.suppress(email, false);
  assert.equal(calls[2][1], calls[3][1]);
  assert.notEqual(calls[4][1], calls[5][1]);
  assert.match(calls[2][1], /:stop:[0-9a-f]{64}$/);
});

test("reserve, begin and finalization use atomic commands for the same recipient and request", async () => {
  const { store, calls } = fixture(["reserved", "lake"], "ready", ["pending", id, "1750000000", "sea", 0],
    1, ["accepted"], ["pending"], ["unavailable"]);
  assert.deepEqual(await store.reserve(email, id), { status: "reserved", previousId: "lake" });
  assert.equal(await store.begin(email, id, "sea"), "ready");
  await store.finish(email, id, "pending");
  assert.equal(calls.length, 2);
  assert.deepEqual(await store.inspect(email), { status: "pending", time: 1750000000, requestId: id, photoId: "sea", suppressed: false });
  await store.finish(email, id, "accepted");
  for (const status of ["accepted", "pending", "unavailable"]) {
    assert.deepEqual(await store.reserve(email, id), { status });
  }
  for (const call of calls) {
    assert.equal(call[0], "EVAL");
    assert.deepEqual(call.slice(3, 8), calls[0].slice(3, 8));
    if (call[3 + call[2]] !== "inspect") assert.equal(call[4 + call[2]], id);
  }
  assert.deepEqual(calls[1].slice(-5, -2), ["begin", id, "sea"]);
  assert.equal(calls[1].at(-1), ""); // No encrypted address when the feature is off.
  assert.deepEqual(calls[3].slice(-3), ["finish", id, "accepted"]);
  await assert.rejects(store.begin(email, id, "not@allowed"));
  await assert.rejects(store.reserve(email, "not-a-token"));
});

test("readiness checks the same pause and daily keys as reservation and dispatch, without writes", async () => {
  const { store, calls } = fixture("OK", 0, 1, 1, ["limited"], "limited", 0);
  await store.pause();
  assert.equal(await store.ready(), false);
  await store.resume();
  assert.equal(await store.ready(), true);
  assert.deepEqual(await store.reserve(email, id), { status: "limited" });
  assert.equal(await store.begin(email, id, "sea"), "limited");
  assert.equal(await store.ready(), false);
  assert.deepEqual(calls.map(command => command[0]), ["SET", "EVAL", "DEL", "EVAL", "EVAL", "EVAL", "EVAL"]);
  const [, script, count, pause, daily] = calls[1];
  assert.equal(count, 2);
  assert.deepEqual([...script.matchAll(/redis\.call\("(\w+)"/g)].map(match => match[1]), ["EXISTS", "GET"]);
  assert.equal(calls[0][1], pause);
  assert.equal(calls[2][1], pause);
  for (const call of [calls[4], calls[5]]) {
    assert.equal(call[3], pause);
    assert.equal(call[7], daily);
  }
});

test("storage errors are sanitized and never retried", async () => {
  let count = 0;
  const offline = createStore({ env, fetchImpl: async () => {
    if (++count === 1) throw new Error(env.UPSTASH_REDIS_REST_TOKEN);
    return Response.json({ error: email });
  } });
  await assert.rejects(offline.reserve(email, id), { message: "Photo gift storage unavailable" });
  await assert.rejects(offline.begin(email, id, "sea"), { message: "Photo gift storage unavailable" });
  assert.equal(count, 2);
});

test("the operator check requires explicit test credentials and never touches production keys", async () => {
  let count = 0;
  const keys = [];
  const fetchImpl = async (url, options) => {
    count++;
    assert.equal(url, "https://test.example.invalid");
    const cmd = JSON.parse(options.body);
    if (cmd[0] === "EVAL") {
      keys.push(...cmd.slice(3, 3 + cmd[2]));
      return Response.json({ result: 1 });
    }
    keys.push(cmd[1]);
    if (cmd[0] === "SET") {
      assert.deepEqual(cmd.slice(-2), ["EX", 300]);
      return Response.json({ error: "test writes disabled" });
    }
    assert.deepEqual([cmd[0], cmd[2]], ["EXPIRE", 60]);
    return Response.json({ result: 0 });
  };
  await assert.rejects(checkGiftStore({ env, fetchImpl }), /not configured/);
  assert.equal(count, 0);
  const testEnv = { ...env, PHOTO_GIFT_TEST_REDIS_REST_URL: "https://test.example.invalid",
    PHOTO_GIFT_TEST_REDIS_REST_TOKEN: "isolated" };
  await assert.rejects(checkGiftStore({ env: testEnv, fetchImpl }), /storage unavailable/);
  assert.ok(keys.length >= 6);
  assert.ok(keys.every(key => /^\{photo-gift:check:[a-f0-9-]{36}\}:/.test(key)));
  assert.equal(new Set(keys.map(key => key.split("}")[0])).size, 1);
});
