import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { generateGiftNote, parseGiftNote } from "./photo-gift-note.mjs";
import { needsGiftNote } from "../src/lib/giftNotePolicy.ts";
import handler from "../api/photo-ai.mjs";

const hash = "c".repeat(40);
const assetId = "image-" + hash + "-3000x2000-jpg";
const image = { _id: assetId, _type: "sanity.imageAsset", mimeType: "image/jpeg",
  url: "https://cdn.sanity.io/images/gallery/production/" + hash + "-3000x2000.jpg" };
const photo = {
  _id: "photo_1", _type: "photo", image: { asset: { _ref: assetId } }, title: "PRIVATE-TITLE",
  caption: "PRIVATE-CAPTION", location: "PRIVATE-LOCATION", spot: "PRIVATE-SPOT",
};
const selected = { photo: { _ref: photo._id }, question: "PRIVATE-QUESTION" };
const settings = { _id: "siteSettings-main", _type: "siteSettings", photoGift: { items: [selected] } };
const payload = { action: "generateGiftNote", id: "drafts.ai-gift-note-" + photo._id, runId: "c8dcea8e-375e-449d-81d8-7d53daf64e8a" };
const job = { _id: payload.id, _type: "photoGiftNoteRequest", photoId: photo._id, assetId, _rev: "abc",
  _updatedAt: new Date().toISOString(), status: "queued", runId: payload.runId };
const note = "我先看见水上的一抹白，顺着它才找到那条小船。";

async function read(dataset, q, params) {
  return (await evaluate(parse(q), { dataset, params })).get();
}

async function run({ body = payload, data = [photo, image, job, settings], update, claimOk = true } = {}) {
  const commits = [];
  let claims = 0, requests = 0;
  const result = await generateGiftNote(body, {
    project: "gallery", dataset: "production", wait: async () => {},
    async query(q, params, perspective) {
      assert.equal(perspective, "raw");
      return read(data, q, params);
    },
    async claim(task) {
      claims++;
      assert.equal(task._rev, "abc");
      return claimOk ? async (...args) => commits.push(args) : null;
    },
    async ask(url, instruction, schema, check) {
      requests++;
      assert.equal(url, image.url);
      assert.doesNotMatch(instruction, /PRIVATE-/);
      assert.deepEqual(schema.required, ["note"]);
      update?.(data);
      return check({ note });
    },
  });
  return { commits, result, requests, claims };
}

test("only a private fresh request can claim a generation, duplicate claims cost nothing", async () => {
  for (const body of [{ ...payload, prompt: "override" }, { ...payload, id: "drafts.bad" },
    { ...payload, runId: "not-a-uuid" }, { ...payload, runId: "f8dcea8e-375e-449d-81d8-7d53daf64e8a" }]) {
    assert.equal((await run({ body })).claims, 0);
  }
  for (const change of [{ status: "complete" }, { _updatedAt: "2020-01-01T00:00:00Z" }, { photoId: "other" }]) {
    assert.equal((await run({ data: [photo, image, { ...job, ...change }, settings] })).claims, 0);
  }
  assert.equal((await run({ claimOk: false })).requests, 0);
  const good = await run();
  assert.equal(good.requests, 1);
  assert.deepEqual(good.commits, [[{ status: "complete", note }, ["error"]]]);
});

test("do not use a hidden, replaced, private, disabled or unselected photo even with a queued task", async () => {
  const variants = [
    { aiEnabled: false }, { isHidden: true }, { isPrivate: true }, { visibility: "private" },
    { image: null }, { image: { asset: { _ref: "other" } } },
  ];
  for (const change of variants) {
    const next = { ...photo, ...change };
    for (const data of [[next, image, settings, job],
      [photo, image, settings, job, { ...next, _id: "drafts." + photo._id }]]) {
      assert.equal((await run({ data })).requests, 0, JSON.stringify(change));
    }
  }
  for (const data of [
    [photo, image, job], [photo, job, settings, { ...image, url: "https://example.org/other.jpg" }],
    [photo, image, job, settings, { ...settings, _id: "drafts.siteSettings-main", photoGift: null }],
    [photo, image, job, { ...settings, photoGift: { items: [{ ...selected, noteAuto: false }] } }],
    [photo, image, job, { ...settings, photoGift: { items: Array(12).fill({}).concat(selected) } }],
    [{ ...photo, category: { _ref: "private" } }, { _id: "private", isVisible: false }, image, job, settings],
  ]) assert.equal((await run({ data })).requests, 0);
});

test("draft selections work and removal during generation invalidates the answer", async () => {
  const data = [photo, image, job, { ...settings, _id: "drafts.siteSettings-main" }];
  const reply = await run({ data, update: docs => docs.pop() });
  assert.equal(reply.requests, 1);
  assert.equal(reply.result.status, "error");
  assert.ok(!JSON.stringify(reply.commits).includes(note));
});

test("one or two short sentences only, no HTML, contacts, control characters or calls to action", () => {
  for (const value of [42, "太短了", "我看见了一只鸟。它飞起来了。它又飞走了。", "我看见海面上的小船，你呢？",
    "<a>远处的船正在靠岸</a>", "远处的船[正在靠岸。", "远处的船]正在靠岸。",
    "请联系 aa@example.org", "甲".repeat(121), "我看见海面上的\n小船。"]) {
    assert.equal(parseGiftNote({ note: value }).note, null);
  }
  assert.deepEqual(parseGiftNote({ note: " " + note + " " }), { note });
  assert.ok(needsGiftNote(selected));
  assert.ok(!needsGiftNote({ ...selected, noteAuto: false }));
  assert.ok(!needsGiftNote({ ...selected, note, noteGenerated: "original", notePhotoId: "other" }));
  assert.ok(needsGiftNote({ ...selected, note, noteGenerated: note, notePhotoId: "other" }));
});

test("Studio photo-ai action sends only a scaled image and fixed instruction, writes only to the claimed job", async t => {
  const original = process.env;
  process.env = { SANITY_STUDIO_PROJECT_ID: "gallery", SANITY_STUDIO_DATASET: "production",
    SANITY_WRITE_TOKEN: "fixture", OPENAI_API_KEY: "fixture-model", OPENAI_VISION_MODEL: "current-model",
    OPENAI_API_ENDPOINT: "https://model.invalid/v1/responses" };
  t.after(() => { process.env = original; });
  const calls = [], writes = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.host === "model.invalid") {
      calls.push(JSON.parse(options.body));
      return Response.json({ output_text: JSON.stringify({ note }) });
    }
    assert.equal(url.host, "gallery.api.sanity.io");
    if (url.pathname.includes("/data/query/")) {
      const params = Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("$")).map(([k, v]) => [k.slice(1), JSON.parse(v)]));
      return Response.json({ result: await read([job, photo, image, settings], url.searchParams.get("query"), params) });
    }
    writes.push(...JSON.parse(options.body).mutations);
    return Response.json({ results: [{ document: { _rev: "claimed" } }] });
  });
  const res = { status(code) { this.code = code; return this; }, setHeader() { return this; }, send(text) { this.data = JSON.parse(text); } };
  await handler({ method: "POST", body: payload }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data, { status: "complete", note });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, "current-model");
  assert.equal(calls[0].input[0].content[1].image_url, image.url + "?w=1400&h=1400&fit=max&fm=jpg");
  assert.doesNotMatch(JSON.stringify(calls), /PRIVATE-|siteSettings|drafts\.|runId|photo_1/);
  assert.deepEqual(writes.map(m => [m.patch.id, m.patch.ifRevisionID]), [[payload.id, "abc"], [payload.id, "claimed"]]);
});
