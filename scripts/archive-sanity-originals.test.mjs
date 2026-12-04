import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { archiveSanityOriginals } from "./archive-sanity-originals.mjs";

const original = Buffer.from("original photo bytes");
const sha1hash = createHash("sha1").update(original).digest("hex");
const sha256 = createHash("sha256").update(original).digest("hex");
const filename = `${sha1hash}-12x8.jpg`;
const asset = {
  _id: `image-${sha1hash}-12x8-jpg`,
  url: `https://cdn.sanity.io/images/zj2ik922/production/${filename}`,
  size: original.length,
  sha1hash,
};

function fixture({ raw = original, existing, wrongReadBack = false, uploadStatus = 201, assetRecord = asset } = {}) {
  let stored = existing?.bytes;
  const operations = [];
  const credentials = { sanityToken: "sanity-fixture", bunnyKey: "bunny-fixture" };
  const fetcher = async (input, options) => {
    const url = new URL(input);
    assert.equal(options.redirect, "error");
    if (url.hostname === "zj2ik922.api.sanity.io") {
      operations.push("sanity-inventory");
      assert.equal(url.searchParams.get("$cursor"), '""');
      assert.equal(url.searchParams.get("perspective"), "published");
      return Response.json({ result: [assetRecord] });
    }
    if (url.hostname === "cdn.sanity.io") {
      operations.push("sanity-raw");
      assert.equal(url.href, `${asset.url}?dlRaw=true`);
      assert.equal(options.headers.Authorization, `Bearer ${credentials.sanityToken}`);
      return new Response(raw);
    }

    assert.equal(url.hostname, "sg.storage.bunnycdn.com");
    assert.equal(options.headers.AccessKey, credentials.bunnyKey);
    const directory = "/queenstown-gallery-originals/raw-private/";
    if (url.pathname === directory) {
      operations.push("bunny-inventory");
      return Response.json(stored ? [{ ObjectName: filename, Length: stored.length, Checksum: existing?.checksum }] : []);
    }
    assert.equal(url.pathname, directory + filename);
    if (options.method === "PUT") {
      operations.push("bunny-upload");
      assert.equal(options.headers.Checksum, sha256.toUpperCase());
      assert.equal(options.headers["Content-Length"], String(original.length));
      const chunks = [];
      for await (const chunk of options.body) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      assert.deepEqual(body, original);
      if (uploadStatus === 201) stored = body;
      return new Response(null, { status: uploadStatus });
    }
    operations.push("bunny-read-back");
    return new Response(wrongReadBack ? Buffer.alloc(original.length) : stored);
  };
  return { operations, sync: () => archiveSanityOriginals({ ...credentials, fetcher }) };
}

test("archives the raw asset and verifies it by reading it back", async () => {
  const { sync, operations } = fixture();
  assert.deepEqual(await sync(), { checked: 1, archived: 1, alreadyPresent: 0, failed: 0 });
  assert.deepEqual(operations, ["bunny-inventory", "sanity-inventory", "sanity-raw", "bunny-upload", "bunny-read-back"]);
});

test("skips matching archived assets and checks bytes when Bunny has no recorded checksum", async () => {
  const { sync, operations } = fixture({ existing: { bytes: original, checksum: sha256 } });
  assert.deepEqual(await sync(), { checked: 1, archived: 0, alreadyPresent: 1, failed: 0 });
  assert.deepEqual(operations, ["bunny-inventory", "sanity-inventory"]);

  const olderObject = fixture({ existing: { bytes: original } });
  assert.deepEqual(await olderObject.sync(), { checked: 1, archived: 0, alreadyPresent: 1, failed: 0 });
  assert.deepEqual(olderObject.operations, ["bunny-inventory", "sanity-inventory", "bunny-read-back"]);
});

test("does not send Bunny a Sanity response that fails integrity checks", async () => {
  const { sync, operations } = fixture({ raw: Buffer.alloc(original.length) });
  assert.deepEqual(await sync(), { checked: 1, archived: 0, alreadyPresent: 0, failed: 1 });
  assert.deepEqual(operations, ["bunny-inventory", "sanity-inventory", "sanity-raw"]);
});

test("does not report success when Bunny rejects or returns a damaged copy", async () => {
  for (const options of [{ uploadStatus: 503 }, { wrongReadBack: true }]) {
    const { sync } = fixture(options);
    assert.deepEqual(await sync(), { checked: 1, archived: 0, alreadyPresent: 0, failed: 1 });
  }
});

test("does not use a source URL outside the configured Sanity dataset", async () => {
  const { sync, operations } = fixture({ assetRecord: { ...asset, url: "https://example.com/photo.jpg" } });
  assert.deepEqual(await sync(), { checked: 1, archived: 0, alreadyPresent: 0, failed: 1 });
  assert.deepEqual(operations, ["bunny-inventory", "sanity-inventory"]);
});
