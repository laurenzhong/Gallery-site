import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempDisposable, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { preparePhotoGifts } from "../scripts/prepare-photo-gifts.mjs";
import { readCatalog } from "./photo-gift-catalog.mjs";
import { preparedPhotos, readArtwork } from "./photo-gift-files.mjs";

const mark = gzipSync('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><circle cx="150" cy="50" r="30"/></svg>').toString("base64");
const env = {
  PHOTO_GIFT_ENABLED: "1", VERCEL_ENV: "production", VITE_SANITY_PROJECT_ID: "gallery",
  PHOTO_GIFT_SIGNATURE: mark, PHOTO_GIFT_SIGNATURE_SMALL: mark,
};
const makeDirectory = () => mkdtempDisposable(join(tmpdir(), "gallery-signed-art-"));
const source = () => sharp({ create: { width: 360, height: 240, channels: 3, background: "#134351" } }).jpeg().toBuffer();
const jpeg = bytes => new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });

function mockCatalog(count, getImage) {
  const items = Array.from({ length: count }, (_, i) => {
    const hash = i.toString(16).padStart(40, "0");
    const asset = {
      _type: "sanity.imageAsset", _id: `image-${hash}-360x240-jpg`,
      url: `https://cdn.sanity.io/images/gallery/production/${hash}-360x240.jpg`,
    };
    return { photo: { _id: "sea" + i, _type: "photo", title: "海面", asset } };
  });
  return (url, options) => {
    if (url.startsWith("https://gallery.api.sanity.io/")) return Response.json({ result: { items } });
    return getImage(url, options);
  };
}

test("no network or stale selection on disabled and preview builds", async () => {
  await using tmp = await makeDirectory();
  const directory = tmp.path;
  let calls = 0;
  for (const settings of [{}, { ...env, PHOTO_GIFT_ENABLED: "0" }, { ...env, VERCEL_ENV: "preview" }]) {
    const config = { directory, env: settings, fetchImpl: () => { calls++; } };
    assert.equal(await preparePhotoGifts(config), 0);
    assert.deepEqual(await preparedPhotos([{ id: "a", url: "url" }], config), []);
  }
  assert.equal(calls, 0);
  assert.deepEqual(await readdir(directory), ["manifest.json"]);
  assert.deepEqual(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")), {});
});

test("enabled builds require both private signatures before accessing the catalog", async () => {
  await using tmp = await makeDirectory();
  let calls = 0;
  for (const key of ["PHOTO_GIFT_SIGNATURE", "PHOTO_GIFT_SIGNATURE_SMALL"]) {
    const config = { directory: tmp.path, env: { ...env, [key]: undefined }, fetchImpl: () => { calls++; } };
    await assert.rejects(preparePhotoGifts(config), /signatures missing or invalid/);
  }
  assert.equal(calls, 0);
  assert.deepEqual(JSON.parse(await readFile(join(tmp.path, "manifest.json"), "utf8")), {});
});

test("private pairs are keyed by the approved photo and asset version, and require both files", async () => {
  await using tmp = await makeDirectory();
  const directory = tmp.path;
  const input = await source();
  const config = { directory, env, fetchImpl: mockCatalog(1, () => jpeg(input)) };
  const [photo] = await readCatalog(config);
  const key = createHash("sha256").update(photo.id + photo.url).digest("hex");
  assert.equal(await readArtwork(photo, config), null);
  assert.equal(await preparePhotoGifts(config), 1);
  assert.deepEqual((await readdir(directory)).sort(), [key + ".jpg", key + ".preview.jpg", "manifest.json"].sort());
  const other = { ...photo, url: photo.url + "&v=2" };
  assert.deepEqual(await preparedPhotos([photo, other], config), [photo]);
  assert.equal(await readArtwork(other, config), null);
  const files = await readArtwork(photo, config);
  assert.ok(files.attachment.length && files.preview.length);
  assert.notDeepEqual(files.attachment, input);
  assert.deepEqual(await preparedPhotos([photo], { directory, env: {} }), []);
  await writeFile(join(directory, key + ".preview.jpg"), "");
  assert.deepEqual(await preparedPhotos([photo], config), []);
  assert.equal(await readArtwork(photo, config), null);
  await writeFile(join(directory, key + ".preview.jpg"), files.preview);
  await preparePhotoGifts({ directory, env: {} });
  assert.deepEqual(await preparedPhotos([photo], config), []);
});

test("download only bounded JPEG derivatives, skipping failed items without losing the ready pair", async t => {
  await using tmp = await makeDirectory();
  const input = await source();
  const warn = t.mock.method(console, "warn", () => {});
  const replies = [
    new Response(null, { status: 404 }),
    new Response(input, { headers: { "Content-Type": "image/png" } }),
    new Response(input, { headers: { "Content-Type": "image/jpeg", "Content-Length": "999999999" } }),
    jpeg("invalid"),
    jpeg(input),
  ];
  const requests = [];
  const config = { directory: tmp.path, env, fetchImpl: mockCatalog(replies.length, (url, options) => {
    requests.push({ url, options });
    return replies.shift();
  }) };
  assert.equal(await preparePhotoGifts(config), 1);
  assert.equal(warn.mock.callCount(), 4);
  assert.equal(requests.length, 5);
  for (const { url, options } of requests) {
    assert.ok(url.startsWith("https://cdn.sanity.io/images/gallery/production/") && url.endsWith("&fm=jpg"));
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
  }
  const catalog = await readCatalog(config);
  assert.deepEqual(await preparedPhotos(catalog, config), [catalog.at(-1)]);
});

test("a build cannot include more than twelve pairs", async () => {
  await using tmp = await makeDirectory();
  const input = await source();
  const config = { directory: tmp.path, env, fetchImpl: mockCatalog(13, () => jpeg(input)) };
  assert.equal(await preparePhotoGifts(config), 12);
  assert.equal((await preparedPhotos(await readCatalog(config), config)).length, 12);
  assert.equal((await readdir(tmp.path)).length, 25);
});
