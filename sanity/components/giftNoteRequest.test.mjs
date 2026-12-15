import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { requestGiftNote } from "./giftNoteRequest.ts";

const photoId = "photo-lake";
const id = "drafts.ai-gift-note-" + photoId;
const assetId = "image-" + "a".repeat(40) + "-1800x1200-jpg";
const note = "远处的湖面还有微光。";
const ref = _ref => ({ _type: "reference", _ref });
const job = (status, extra = {}) => ({
  _id: id, _type: "photoGiftNoteRequest", _rev: randomUUID(), _updatedAt: new Date().toISOString(),
  photoId, assetId, runId: randomUUID(), status, ...extra,
});

function setup(t) {
  const photo = { _id: photoId, _type: "photo", title: "湖面", image: { asset: ref(assetId) }, category: ref("lake") };
  const docs = [photo, { _id: "lake", _type: "category", isVisible: true },
    { _id: assetId, _type: "sanity.imageAsset", mimeType: "image/jpeg", url: "https://example.invalid/asset.jpg" }];
  const data = { docs, posts: [], writes: [], probes: 0, reads: 0, job: null, available: true };
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) =>
    ms === 500 ? setImmediate(fn, ...args) : timer(fn, ms, ...args));
  const write = (doc, revision) => {
    if (data.denied) throw Object.assign(new Error("private permissions"), { statusCode: 403 });
    if (revision !== data.job?._rev) throw Object.assign(new Error("conflict"), { statusCode: 409 });
    data.job = { ...doc, _rev: randomUUID(), _updatedAt: new Date().toISOString() };
    data.writes.push(data.job);
  };
  data.client = {
    async fetch(query, params, options) {
      assert.equal(options.perspective, "raw");
      assert.equal(options.useCdn, false);
      data.reads++;
      const dataset = structuredClone(data.job ? [...docs, data.job] : docs);
      return (await evaluate(parse(query), { dataset, params })).get();
    },
    async create(doc) { write(doc); },
    patch(target) {
      assert.equal(target, id);
      const doc = { ...data.job };
      let rev;
      return {
        ifRevisionId(value) { rev = value; return this; },
        set(fields) { Object.assign(doc, fields); return this; },
        unset(fields) { for (const field of fields) delete doc[field]; return this; },
        async commit() { write(doc, rev); },
      };
    },
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/photo-ai");
    assert.equal(init.redirect, "error");
    if (init.method === "HEAD") {
      data.probes++;
      return new Response(null, { status: data.available ? 204 : 503 });
    }
    assert.equal(init.method, "POST");
    data.posts.push(JSON.parse(init.body));
    if (data.respond) return data.respond();
    data.job = { ...data.job, status: "complete", note, _rev: randomUUID() };
    return Response.json({ status: "complete", note });
  });
  return data;
}

test("concurrent Studio tabs share one creation and one manual refresh, without changing any photo or story", async t => {
  const data = setup(t);
  const before = structuredClone(data.docs);
  const tabs = refresh => Promise.all([1, 2].map(() => requestGiftNote({ ...data.client }, photoId, refresh)));
  assert.deepEqual(await tabs(false), [note, note]);
  assert.equal(await requestGiftNote(data.client, photoId), note);
  assert.equal(data.probes, 2);
  assert.equal(data.posts.length, 1);
  assert.deepEqual(await tabs(true), [note, note]);
  assert.equal(data.posts.length, 2);
  assert.equal(data.writes.length, 2);
  assert.notEqual(data.posts[0].runId, data.posts[1].runId);
  for (const [i, written] of data.writes.entries()) {
    const { runId, _updatedAt, _rev, ...fields } = written;
    assert.ok(_updatedAt && _rev);
    assert.match(runId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual(fields, { _id: id, _type: "photoGiftNoteRequest", photoId, assetId, status: "queued" });
    assert.deepEqual(data.posts[i], { action: "generateGiftNote", id, runId });
  }
  assert.deepEqual(data.docs, before);
});

test("both published eligibility and draft vetoes apply before using even a complete cache", async t => {
  const data = setup(t);
  data.job = job("complete", { note });
  const [photo, category] = data.docs;
  for (const override of [{ aiEnabled: false }, { isHidden: true }, { isPrivate: true }, { image: null }]) {
    data.docs[0] = { ...photo, ...override };
    await assert.rejects(requestGiftNote(data.client, photoId), /公开/);
  }
  data.docs[0] = photo;
  category.isVisible = false;
  await assert.rejects(requestGiftNote(data.client, photoId), /公开/);
  category.isVisible = true;
  for (const override of [{ aiEnabled: false }, { isHidden: true }, { image: { asset: ref("image-new") } }]) {
    data.docs.push({ ...photo, ...override, _id: "drafts." + photoId });
    await assert.rejects(requestGiftNote(data.client, photoId), /公开/);
    data.docs.pop();
  }
  for (const invalid of ["drafts.photo", "private.id", "", "x".repeat(109)]) {
    await assert.rejects(requestGiftNote(data.client, invalid), /已发布/);
  }
  assert.equal(data.probes + data.writes.length + data.posts.length, 0);
});

test("an unavailable endpoint, non-editor or conflicting document cannot dispatch a generation", async t => {
  const data = setup(t);
  data.available = false;
  await assert.rejects(requestGiftNote(data.client, photoId), /未接通/);
  data.available = true;
  data.denied = true;
  await assert.rejects(requestGiftNote(data.client, photoId), /编辑权限/);
  data.job = job("complete", { _type: "photoStoryRequest", note });
  await assert.rejects(requestGiftNote(data.client, photoId), /不匹配/);
  assert.equal(data.writes.length + data.posts.length, 0);
});

test("in-flight jobs only poll briefly, errors and expired jobs require a manual retry", async t => {
  const data = setup(t);
  for (const status of ["queued", "processing"]) {
    data.job = job(status);
    const before = data.reads;
    await assert.rejects(requestGiftNote(data.client, photoId, true), /正在生成/);
    assert.ok(data.reads - before <= 6);
    data.job._updatedAt = new Date(Date.now() - 181_000).toISOString();
    await assert.rejects(requestGiftNote(data.client, photoId), /手动重试/);
  }
  data.job = job("error", { error: "private details" });
  await assert.rejects(requestGiftNote(data.client, photoId), /手动重试/);
  assert.equal(data.posts.length, 0);
  assert.equal(await requestGiftNote(data.client, photoId, true), note);
  assert.equal(data.posts.length, 1);
  assert.ok(!("error" in data.writes[0]));
});

test("409 or a lost response recovers the matching saved note without another POST", async t => {
  const data = setup(t);
  for (const mode of ["conflict", "lost"]) {
    data.job = job("complete", { assetId: "image-previous", note: "旧照片" });
    data.respond = () => {
      data.job = { ...data.job, status: "complete", note };
      if (mode === "lost") throw new Error("network interrupted");
      return new Response(null, { status: 409 });
    };
    assert.equal(await requestGiftNote(data.client, photoId), note);
  }
  assert.equal(data.posts.length, 2);
});

test("reject invalid API results and do not deliver a note if consent changes in flight", async t => {
  const data = setup(t);
  for (const body of [{ status: "error", error: "private" }, { status: "complete", note: 5 },
    { status: "complete", note: " " }, { status: "complete", note: "图".repeat(121) }, { note }]) {
    data.job = null;
    data.respond = () => Response.json(body);
    await assert.rejects(requestGiftNote(data.client, photoId), /^Error: 未能生成短笺，请手动重试。$/);
  }
  data.job = null;
  data.respond = () => {
    data.docs[0].aiEnabled = false;
    return Response.json({ status: "complete", note });
  };
  await assert.rejects(requestGiftNote(data.client, photoId), /公开/);
});
