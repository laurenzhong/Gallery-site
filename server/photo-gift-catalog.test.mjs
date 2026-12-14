import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { readCatalog } from "./photo-gift-catalog.mjs";

const env = { VITE_SANITY_PROJECT_ID: "gallery", SANITY_WRITE_TOKEN: "never-used" };
const base = "https://cdn.sanity.io/images/gallery/production/";
const ref = _ref => ({ _type: "reference", _ref });
const asset = (letter, format = "jpg") => ({
  _type: "sanity.imageAsset", _id: `image-${letter.repeat(40)}-4000x3000-${format}`,
  url: base + letter.repeat(40) + "-4000x3000." + format,
});
const original = asset("a");
const photo = (_id, extra = {}) => ({
  _id, _type: "photo", title: "海面", image: { asset: ref(original._id) }, ...extra,
});
const entry = (id, extra = {}) => ({ photo: ref(id), enabled: true, ...extra });
const settings = (items, enabled = true) => ({
  _type: "siteSettings", _id: "siteSettings-main", photoGift: { enabled, items },
});

// Execute the actual production GROQ over fixtures on each request, without a network.
function read(dataset) {
  return readCatalog({ env, fetchImpl: async (url, options) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, "https://gallery.api.sanity.io");
    assert.equal(endpoint.pathname, "/v2025-02-19/data/query/production");
    assert.equal(endpoint.searchParams.get("perspective"), "published");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    assert.doesNotMatch(url, /never-used/);
    const query = parse(endpoint.searchParams.get("query"));
    return Response.json({ result: await (await evaluate(query, { dataset })).get() });
  } });
}

test("only the published singleton controls gifts and a changed switch applies on the next read", async () => {
  const config = settings([entry("sea")]);
  const docs = [original, photo("sea"), { ...config, _id: "drafts.siteSettings-main" },
    { ...config, _id: "another-site-settings" }];
  assert.deepEqual(await read(docs), []);
  docs.push(config);
  assert.equal((await read(docs)).length, 1);
  config.photoGift.enabled = false;
  assert.deepEqual(await read(docs), []);
  config.photoGift = { enabled: true, items: [] };
  assert.deepEqual(await read(docs), []);
});

test("unselected, disabled, private, unpublished, hidden and missing photos cannot enter the draw", async () => {
  const unavailable = [
    photo("hidden", { isHidden: true }), photo("drafts.sea"), photo("versions.release.sea"), photo("private.sea"),
    photo("secret", { isPrivate: true }), photo("untitled", { title: " " }), photo("empty", { image: null }),
    photo("invalid", { _type: "story" }), photo("private-category", { category: ref("hidden-category") }),
    photo("missing-category", { category: ref("removed") }), photo("broken", { image: { asset: ref("missing") } }),
  ];
  const config = settings(unavailable.map(doc => entry(doc._id)));
  const docs = [config, original, ...unavailable, photo("off"), photo("unset"), photo("not-selected"),
    { _type: "category", _id: "hidden-category", isVisible: false }];
  assert.deepEqual(await read(docs), []);
  config.photoGift.items = [entry("not-present"), entry("off", { enabled: false }), entry("unset", { enabled: null })];
  assert.deepEqual(await read(docs), []);
});

test("the catalog never exceeds the twelve-photo private build limit", async () => {
  const photos = Array.from({ length: 13 }, (_, i) => photo("photo-" + i));
  const items = await read([settings(photos.map(doc => entry(doc._id))), original, ...photos]);
  assert.equal(items.length, 12);
  assert.equal(items.at(-1).id, "photo-11");
});

test("single eligible record per ID, stable JPEG names, clean text and no other metadata", async () => {
  const config = settings([
    entry("sea", { note: "  日落\n海风  ", question: "你在哪里？", filename: "Ethan-Blue.jpg" }),
    entry("sea", { note: "duplicate" }), entry("lake", { filename: "../private\r\n.jpg" }),
  ]);
  const docs = [config, original, photo("sea", { altText: "一只鸟", category: ref("ocean"), spot: "private" }),
    { _id: "ocean", _type: "category", isVisible: true }, photo("lake", { title: " 湖面 " })];
  const url = original.url + "?w=3000&fit=max&q=95&fm=jpg";
  assert.deepEqual(await read(docs), [
    { id: "sea", title: "海面", alt: "一只鸟", note: "日落 海风", question: "你在哪里？", filename: "Ethan-Blue.jpg", url },
    { id: "lake", title: "湖面", alt: "湖面", note: "", question: "", filename: "Ethan-aaaaaaaaaaaa.jpg", url },
  ]);
});

test("only canonical image asset URLs for this exact project and dataset are accepted", async () => {
  const readAsset = item => read([settings([entry("sea")]), photo("sea", { image: { asset: ref(item._id) } }), item]);
  for (const format of ["jpg", "jpeg", "png", "webp"]) assert.equal((await readAsset(asset("b", format))).length, 1);
  for (const item of [
    asset("b", "svg"), { ...original, _type: "sanity.fileAsset" },
    ...[original.url + "?w=10", original.url.replace("production", "test"), original.url.replace("gallery", "other"),
      original.url.replace("https:", "http:"), original.url.replace("io/", "io.evil/"), asset("b").url,
    ].map(url => ({ ...original, url })),
  ]) assert.deepEqual(await readAsset(item), []);
});

test("missing or invalid config never makes a request, transport failure never yields a fallback", async () => {
  for (const config of [{}, { VITE_SANITY_PROJECT_ID: "wrong.example" }, { ...env, VITE_SANITY_DATASET: "x/y" }]) {
    assert.deepEqual(await readCatalog({ env: config, fetchImpl: () => assert.fail("unexpected fetch") }), []);
  }
  await assert.rejects(readCatalog({ env, fetchImpl: async () => new Response("", { status: 503 }) }), /unavailable/);
});
