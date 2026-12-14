import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { createStore } from "./photo-gift-store.mjs";
import { indexHistory } from "../scripts/index-photo-gift-history.mjs";

const id = randomUUID();
const address = "Me+private@example.org";
const env = {
  KV_REST_API_URL: "https://fixture.invalid",
  KV_REST_API_TOKEN: "example-no-credentials",
  PHOTO_GIFT_RECORD_KEY: randomBytes(32).toString("base64"),
  PHOTO_GIFT_HMAC_KEY: randomBytes(32).toString("hex"),
};
const prefix = "{photo-gift:v1}:";

function mock() {
  const calls = [];
  const responses = [];
  const fetchImpl = async (_, init) => {
    assert.ok(!init.body.includes(address) && !init.body.includes(env.PHOTO_GIFT_HMAC_KEY)
      && !init.body.includes(env.PHOTO_GIFT_RECORD_KEY));
    calls.push(JSON.parse(init.body));
    return Response.json({ result: responses.shift() });
  };
  const store = createStore({ env, fetchImpl });
  return { store, calls, responses, fetchImpl };
}

async function encryptedRecord(fixture) {
  const { store, calls, responses } = fixture;
  responses.push("ready");
  assert.equal(await store.begin(address, id, "sea"), "ready");
  const cmd = calls.at(-1);
  assert.equal(cmd[2], 9);
  assert.equal(cmd[11], prefix + "record:" + id);
  assert.match(cmd[1], /EXPIREAT.*stamp \+ lifetime/);
  assert.match(cmd[1], /lifetime = 90 \* 86400/);
  const [digest, box] = cmd.slice(-2);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.match(box, /^[a-zA-Z0-9_-]+$/);
  return [1, digest, "sea", "1797259999", "accepted", box];
}

test("message encryption is randomized and authenticated for the request, work and recipient", async () => {
  const fixture = mock();
  const row = await encryptedRecord(fixture);
  const other = await encryptedRecord(fixture);
  assert.notEqual(row[5], other[5]);
  const { store, responses, fetchImpl } = fixture;
  responses.push([row], [row]);
  assert.equal(await store.revealRecord(id), address);
  await assert.rejects(store.revealRecord(randomUUID()), /authenticate/);
  for (const [index, value] of [[1, "f".repeat(64)], [2, "sun"], [5, row[5].slice(1)]]) {
    responses.push([row.with(index, value)]);
    await assert.rejects(store.revealRecord(id), /authenticate/);
  }
  const wrong = createStore({ env: { ...env, PHOTO_GIFT_RECORD_KEY: randomBytes(32).toString("base64") }, fetchImpl });
  responses.push([row]);
  await assert.rejects(wrong.revealRecord(id), /authenticate/);
  assert.throws(() => createStore({ env: { ...env, PHOTO_GIFT_RECORD_KEY: "invalid" } }));
});

test("only the single-record response contains the address, flags are keyed by original recipient", async () => {
  const fixture = mock();
  const { store, calls, responses } = fixture;
  const row = await encryptedRecord(fixture);
  responses.push([1, 1, 0, ["sea", "17"], [id]], [row], [1]);
  const page = await store.listRecords(99);
  assert.deepEqual(page.stats, { total: 17, today: 1, pending: 0, photos: [{ photoId: "sea", count: 17 }] });
  assert.equal(page.page, 1);
  assert.deepEqual(page.rows, [{
    id, photoId: "sea", time: 1797259999, status: "accepted", hasEmail: true,
    maskedEmail: "M***@e***.org", suppressed: true,
  }]);
  for (const item of [address, "private", row[1], row[5]]) assert.ok(!JSON.stringify(page).includes(item));
  assert.deepEqual(calls.at(-1).slice(3), [prefix + "stop:" + row[1]]);
  responses.push([row], 0, [row], -1, [], []);
  assert.equal(await store.suppressRecord(id, false), false);
  assert.equal(calls.at(-1)[4], prefix + "stop:" + row[1]);
  assert.equal(calls.at(-1).at(-1), "allow");
  assert.equal(await store.suppressRecord(id, true), null);
  assert.equal(await store.revealRecord(id), null);
  assert.equal(await store.suppressRecord(id, false), null);
  const count = calls.length;
  await assert.rejects(store.listRecords(-1));
  await assert.rejects(store.suppressRecord(id, "false"));
  await assert.rejects(store.revealRecord(address));
  assert.equal(calls.length, count);
});

test("legacy receipts keep their original time and can be suppressed without storing an email", async () => {
  const { store, calls, responses, fetchImpl } = mock();
  const digest = "a".repeat(64);
  const source = prefix + "last:" + digest;
  const scan = [["0", [source, source, prefix + "stop:" + digest]], [id, "sun"]];
  responses.push(...scan, ["0", []]);
  assert.deepEqual(await indexHistory({ env, fetchImpl }), { found: 1, indexed: 0 });
  assert.ok(calls.every(c => ["SCAN", "HMGET"].includes(c[0])));
  responses.push(...scan, 1, ["0", []]);
  assert.deepEqual(await indexHistory({ env, fetchImpl, apply: true }), { found: 1, indexed: 1 });
  const imp = calls.find(c => c[0] === "EVAL");
  assert.equal(imp[3], source);
  assert.match(imp[1], /stamp \+ lifetime/);
  assert.match(imp[1], /if existing then return 0 end/);
  assert.deepEqual(imp.slice(-3), [id, digest, "accepted"]);
  const legacy = [[1, digest, "sun", "1797259999", "accepted", ""]];
  responses.push(legacy, legacy, 1);
  assert.equal(await store.revealRecord(id), null);
  assert.equal(await store.suppressRecord(id, true), true);
  assert.equal(calls.at(-1)[4], prefix + "stop:" + digest);
});
