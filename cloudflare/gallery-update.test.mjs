import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { parse, evaluate } from "groq-js";
import worker, { GalleryUpdate } from "./image-dispatch.mjs";
import { publicationState } from "./gallery-update.mjs";
import { storyPublicationQuery } from "../src/lib/storyPublication.ts";

const projection = parse(await readFile(new URL("./publication-event.groq", import.meta.url), "utf8"), { mode: "delta" });
const read = async (query, args) => (await evaluate(query, args)).get();
const date = day => new Date(Date.UTC(2026, 0, day, 8)).toISOString();
const ref = _ref => ({ _type: "reference", _ref });
const asset = { _type: "sanity.imageAsset", _id: "a", url: "https://example.org/p.jpg", originalFilename: "p.jpg" };
const photo = { _type: "photo", _id: "p", title: "Coast", image: { asset: ref("a") }, _updatedAt: date(1) };
const story = { _type: "story", _id: "s", title: "Light", coverPhoto: ref("p"), independent: true, _updatedAt: date(2) };
const project = (dataset, before, after, at) => read(projection, { dataset, before, after, timestamp: new Date(at) });

async function change(previous, day, documents, before = null, after = null) {
  const at = Date.parse(date(day));
  const dataset = [asset, ...documents];
  const snapshot = await read(parse(storyPublicationQuery), { dataset });
  const event = before || after ? { ...await project(dataset, before, after, at), at } : null;
  return publicationState(snapshot, previous, event, at);
}

test("published additions, edits, deletes and unpublishing persist even when nothing remains", async () => {
  let state = await change(null, 3, [photo, story]);
  assert.equal(state.latest, Date.parse(date(2)));
  const other = { ...photo, _id: "other", _updatedAt: date(4), date: "2040-01-01" };
  state = await change(state, 4, [photo, story, other], null, other);
  assert.equal(state.latest, Date.parse(date(4)));
  const edit = { ...story, title: "Edited", _updatedAt: date(5) };
  state = await change(state, 5, [photo, edit, other], story, edit);
  assert.equal(state.latest, Date.parse(date(5)));
  state = await change(state, 6, [photo, edit], other, null);
  assert.equal(state.latest, Date.parse(date(6)));
  state = await change(state, 7, [photo], edit, null);
  assert.equal(state.latest, Date.parse(date(7)));
  state = await change(state, 8, [], photo, null);
  assert.equal(state.latest, Date.parse(date(8)));
  state = await change(state, 10, []);
  assert.equal(state.latest, Date.parse(date(8)));
  const cold = await change(null, 12, [photo], story, null);
  assert.equal(cold.latest, Date.parse(date(12)));
});

test("hidden photos, invisible categories, hidden or unplaced stories and settings do not count", async () => {
  const hidden = { ...photo, _id: "private", isHidden: true, _updatedAt: date(5) };
  const category = { _id: "c", _type: "category", isVisible: false };
  const privateCategory = { ...hidden, _id: "pc", isHidden: false, category: ref("c") };
  const documents = [photo, category];
  let state = await change(null, 3, documents);
  for (const doc of [hidden, privateCategory, { ...story, independent: false }, { ...story, isHidden: true },
    { ...story, coverPhoto: ref("private") }, { _type: "siteSettings", _id: "settings" }]) {
    state = await change(state, 6, [...documents, doc], null, doc);
    state = await change(state, 7, documents, doc, null);
    assert.equal(state.latest, Date.parse(date(1)));
  }
  const unpublished = { ...photo, isHidden: true };
  state = await change(state, 8, [unpublished], photo, unpublished);
  assert.equal(state.latest, Date.parse(date(8)));
  state = await change(state, 9, [photo], unpublished, photo);
  assert.equal(state.latest, Date.parse(date(9)));
  const shown = { ...category, isVisible: true };
  state = await change(state, 10, [photo, shown, privateCategory], category, shown);
  assert.equal(state.latest, Date.parse(date(10)));
});

test("scheduled stories use publication time, even if the next event is a later settings edit", async () => {
  const scheduled = { ...story, publishedAt: date(8), _updatedAt: date(3) };
  let state = await change(null, 2, [photo]);
  state = await change(state, 3, [photo, scheduled], null, scheduled);
  assert.equal(state.latest, Date.parse(date(1)));
  assert.ok(state.refreshAt <= Date.parse(date(8)));
  const settings = { _type: "siteSettings", _id: "settings" };
  state = await change(state, 10, [photo, scheduled], settings, settings);
  assert.equal(state.latest, Date.parse(date(8)));
});

test("signed public changes survive restarts and out-of-order retries, without exposing documents", async t => {
  const data = new Map();
  const storage = { get: key => data.get(key), put: (key, value) => data.set(key, value) };
  const env = {
    SANITY_WEBHOOK_SECRET: "test", GALLERY_ACTIONS_TOKEN: "test",
    GALLERY_UPDATE: { idFromName: name => name, get: () => ({
      fetch: (url, options) => new GalleryUpdate({ storage, blockConcurrencyWhile: fn => fn() }).fetch(new Request(url, options)),
    }) },
  };
  let calls = 0;
  let broken = false;
  t.mock.method(globalThis, "fetch", async url => {
    if (String(url).startsWith("https://api.github.com/")) {
      calls++;
      return new Response(null, { status: 204 });
    }
    assert.equal(url.searchParams.get("perspective"), "published");
    assert.equal(url.hostname, "zj2ik922.api.sanity.io");
    if (broken) return new Response(null, { status: 503 });
    return Response.json({ result: await read(parse(url.searchParams.get("query")), { dataset: [asset, photo] }) });
  });
  const fetchDate = async () => {
    const result = await worker.fetch(new Request("https://test/gallery-update.json"), env);
    assert.equal(result.headers.get("Cache-Control"), "no-store");
    return result.json();
  };
  const event = await project([photo, asset], story, null, date(6));
  async function post(time, data = event) {
    const body = JSON.stringify(data);
    const now = Date.now();
    const mac = createHmac("sha256", env.SANITY_WEBHOOK_SECRET).update(now + "." + body).digest("base64url");
    return worker.fetch(new Request("https://test/sanity", {
      method: "POST", body, headers: { "sanity-webhook-signature": "t=" + now + ",v1=" + mac, "sanity-transaction-time": time },
    }), env);
  }
  assert.deepEqual(await fetchDate(), { updatedAt: date(1) });
  assert.equal((await post(date(6))).status, 202);
  assert.equal((await post(date(4))).status, 202);
  await post(date(7), { ...event, _id: "drafts.s" });
  await post(date(8), { ...event, _id: "versions.release.s" });
  assert.deepEqual(await fetchDate(), { updatedAt: date(6) });
  broken = true;
  assert.equal((await post(date(10))).status, 503);
  assert.equal(calls, 5);
  assert.deepEqual(await fetchDate(), { updatedAt: date(6) });
});
