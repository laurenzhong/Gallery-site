import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { evaluate, parse } from "groq-js";
import { writeReadyRecords } from "./photoImportRecords.ts";
import { matchesPhotoSlug, photoPath } from "../../src/lib/routes.ts";
import { cmsPhotosQuery } from "../../src/lib/cmsQueries.ts";

function record(itemId, asset, { index = 0, name = "shared", album, video } = {}) {
  return {
    index,
    alternateSlug: name + "-" + itemId,
    photo: {
      _type: "photo", _id: itemId, sourceFilename: name + ".jpg",
      image: { asset: { _type: "reference", _ref: asset } },
      ...(video && { liveVideo: { _type: "file", asset: { _type: "reference", _ref: video } } }),
      slug: { _type: "slug", current: name },
      ...(album && { album: { _type: "reference", _ref: album } }),
    },
  };
}

function memoryClient(initial = []) {
  const documents = new Map(initial.map((doc) => [doc._id, doc]));
  return {
    documents, loseAcknowledgement: false,
    async fetch(query, params) {
      const dataset = structuredClone([...documents.values()]);
      return (await evaluate(parse(query), { dataset, params })).get();
    },
    async getDocument(id) { return documents.get(id); },
    transaction() {
      const pending = [];
      const client = this;
      return {
        create(doc) { pending.push(doc); return this; },
        async commit() {
          if (pending.some((doc) => documents.has(doc._id))) throw new Error("Document already exists");
          for (const doc of pending) documents.set(doc._id, doc);
          if (client.loseAcknowledgement) {
            client.loseAcknowledgement = false;
            throw new Error("Lost commit acknowledgement");
          }
        },
      };
    },
  };
}

test("loose imports retain same-name originals and skip repeated asset IDs in and across batches", async () => {
  const client = memoryClient([record("legacy", "image-original").photo]);
  const [a, b, c] = await writeReadyRecords(client, [
    record("a", "image-first"), record("b", "image-first", { index: 1 }),
    record("c", "image-second", { index: 2 }),
  ], false);
  assert.deepEqual([a.status, b.status, c.status], ["saved", "skipped", "saved"]);
  assert.equal(a.id, b.id);
  assert.equal(client.documents.size, 3);
  assert.equal(new Set([...client.documents.values()].map((p) => p.slug.current)).size, 3);
  const [existing] = await writeReadyRecords(client, [record("renamed", "image-original", { name: "other" })], false);
  assert.deepEqual([existing.status, existing.id], ["skipped", "legacy"]);
});

test("resume recognizes the original queue item after a lost acknowledgement", async () => {
  const client = memoryClient();
  client.loseAcknowledgement = true;
  const item = record("recover", "image-one");
  const [saved] = await writeReadyRecords(client, [item], false);
  const [resumed] = await writeReadyRecords(client, [item], false);
  const [reselected] = await writeReadyRecords(client, [record("other", "image-one")], false);
  assert.deepEqual(saved, resumed);
  assert.equal(resumed.status, "saved");
  assert.equal(reselected.status, "skipped");
  assert.equal(client.documents.size, 1);
});

test("simultaneous loose imports of the same asset create one record", async () => {
  const client = memoryClient();
  const batches = await Promise.all(["a", "b"].map((item) =>
    writeReadyRecords(client, [record(item, "image-same")], false)));
  assert.deepEqual(batches.map(([row]) => row.status).sort(), ["saved", "skipped"]);
  assert.equal(client.documents.size, 1);
});

test("independent clients importing different same-name JPEGs get independently addressable URLs", async () => {
  const store = memoryClient();
  const assets = await Promise.all(["red", "blue"].map(async background => {
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background } }).jpeg().toBuffer();
    return `image-${createHash("sha1").update(jpeg).digest("hex")}-8x8-jpg`;
  }));
  const clients = [Object.create(store), Object.create(store)];
  await Promise.all(clients.map((client, i) =>
    writeReadyRecords(client, [record("queue-" + i, assets[i], { name: "dsc001" })], false)));
  for (const id of assets) store.documents.set(id, { _id: id, _type: "sanity.imageAsset", url: "https://cdn.example/" + id });
  const fresh = await store.fetch(cmsPhotosQuery, {});
  assert.equal(fresh.length, 2);
  assert.equal(new Set(fresh.map(p => p.slug)).size, 2);
  const legacy = { id: "photo-old", slug: "old-cms-slug", filename: "dsc001.jpg" };
  const catalog = [...fresh, legacy];
  for (const p of catalog) {
    const route = photoPath(p).slice("/photos/".length);
    assert.deepEqual(catalog.filter(row => matchesPhotoSlug(row, route)), [p]);
  }
  for (const p of fresh) {
    assert.match(photoPath(p), /^\/photos\/dsc001-[a-f0-9]{40}$/);
    const snapshotRoute = photoPath({ id: p.id, filename: p.filename }).slice("/photos/".length);
    assert.deepEqual(catalog.filter(row => matchesPhotoSlug(row, snapshotRoute)), [p]);
  }
  assert.equal(photoPath(legacy), "/photos/dsc001");
  assert.equal(photoPath({ filename: "dsc001.jpg" }), "/photos/dsc001");
  assert.ok(matchesPhotoSlug(legacy, "old-cms-slug"));
});

test("an edited photo can keep its ID while the original asset is imported again", async () => {
  const client = memoryClient();
  const [first] = await writeReadyRecords(client, [record("first", "image-old")], false);
  client.documents.get(first.id).image.asset._ref = "image-replacement";
  const [second] = await writeReadyRecords(client, [record("second", "image-old")], false);
  assert.notEqual(first.id, second.id);
  assert.equal(client.documents.get(first.id).image.asset._ref, "image-replacement");
  assert.equal(client.documents.get(second.id).image.asset._ref, "image-old");
});

test("folder imports reuse assets across albums and skip duplicates within the target album", async () => {
  const original = record("before", "image-shared", { album: "other" }).photo;
  const client = memoryClient([original]);
  const item = record("a", "image-shared", { album: "target" });
  const [fresh] = await writeReadyRecords(client, [item], true, { _type: "album", _id: "target" });
  const [resume] = await writeReadyRecords(client, [item], true);
  const [duplicate] = await writeReadyRecords(client, [record("b", "image-shared", { album: "target" })], true);
  assert.deepEqual([fresh.status, resume.status, duplicate.status], ["saved", "saved", "skipped"]);
  assert.equal(client.documents.size, 3);
});

test("resume recognizes photos saved with a queue item ID by older Studio versions", async () => {
  const old = record("old-queue-id", "image-old");
  const client = memoryClient([old.photo]);
  const [resumed] = await writeReadyRecords(client, [old], false);
  assert.equal(resumed.status, "saved");
  assert.equal(resumed.id, "old-queue-id");
  assert.equal(client.documents.size, 1);
});

const videoA = `file-${"a".repeat(40)}-mp4`;
const videoB = `file-${"b".repeat(40)}-mov`;

test("same-name Live Photos keep their individual MP4s and routes in the public catalog", async () => {
  const client = memoryClient([{
    _type: "sanity.imageAsset", _id: "image-cover", url: "https://cdn.example/cover.jpg",
  }]);
  for (const [index, video] of [videoA, videoB].entries()) {
    client.documents.set(video, { _type: "sanity.fileAsset", _id: video, url: `https://cdn.example/${index}.mp4` });
    const row = record("queue-" + index, "image-cover", { video, album: index ? "album" : undefined });
    row.photo.title = "IMG_0123";
    row.photo.sourceFilename = "IMG_0123.MOV";
    await writeReadyRecords(client, [row], !!index);
  }
  const photos = await client.fetch(cmsPhotosQuery, {});
  assert.equal(photos.length, 2);
  assert.deepEqual(photos.map(photo => photo.liveVideoUrl).sort(), ["https://cdn.example/0.mp4", "https://cdn.example/1.mp4"]);
  for (const photo of photos) {
    assert.equal(photo.src, "https://cdn.example/cover.jpg");
    assert.equal(photoPath(photo), "/photos/" + photo.slug);
    for (const route of [photo.slug, photo.id]) {
      assert.deepEqual(photos.filter(row => matchesPhotoSlug(row, route)), [photo]);
    }
  }
});

for (const folder of [false, true]) {
  const album = folder ? "target" : undefined;
  const mode = folder ? "folder" : "loose";

  test(`${mode} imports keep separate videos and a still sharing a cover, skipping repeated videos`, async () => {
    const client = memoryClient();
    const [live, duplicate, other, still] = await writeReadyRecords(client, [
      record("a", "image-cover", { album, video: videoA }),
      record("b", "image-other", { album, video: videoA, index: 1 }),
      record("c", "image-cover", { album, video: videoB, index: 2 }),
      record("d", "image-cover", { album, index: 3 }),
    ], folder);
    assert.deepEqual([live.status, duplicate.status, other.status, still.status], ["saved", "skipped", "saved", "saved"]);
    assert.equal(duplicate.id, live.id);
    assert.equal(live.asset, videoA);
    assert.equal(client.documents.size, 3);
    assert.equal(new Set([...client.documents.values()].map(p => p.slug.current)).size, 3);
    for (const row of [live, other]) {
      const doc = client.documents.get(row.id);
      assert.equal(doc.liveVideo.asset._ref, row.asset);
      assert.equal(doc.studioImport.assetId, row.asset);
      assert.ok(doc.slug.current.includes(row.asset));
      assert.ok(doc._id.startsWith("photo-import-" + row.asset));
    }
    const [repeated] = await writeReadyRecords(client, [record("e", "image-new", { album, video: videoA })], folder);
    assert.deepEqual([repeated.status, repeated.id], ["skipped", live.id]);
  });

  test(`${mode} imports recognize existing live photos without Studio metadata and keep their covers importable`, async () => {
    const client = memoryClient([record("native", "image-cover", { album, video: videoA }).photo]);
    const [still, repeated, live] = await writeReadyRecords(client, [
      record("still", "image-cover", { album }),
      record("repeated", "image-different", { album, video: videoA }),
      record("live", "image-cover", { album, video: videoB }),
    ], folder);
    assert.deepEqual([still.status, repeated.status, live.status], ["saved", "skipped", "saved"]);
    assert.equal(repeated.id, "native");
  });

  test(`${mode} live imports recover a lost acknowledgement even if the preview is regenerated`, async () => {
    const client = memoryClient();
    client.loseAcknowledgement = true;
    const [saved] = await writeReadyRecords(client, [record("queue-id", "image-old", { album, video: videoA })], folder);
    const [resumed] = await writeReadyRecords(client, [record("queue-id", "image-new", { album, video: videoA })], folder);
    assert.equal(saved.status, "saved");
    assert.deepEqual(resumed, saved);
    assert.equal(client.documents.size, 1);
    assert.equal(client.documents.get(saved.id).image.asset._ref, "image-old");
  });

  test(`${mode} simultaneous imports of a video with different covers create one record`, async () => {
    const client = memoryClient();
    const batches = await Promise.all(["a", "b"].map(item =>
      writeReadyRecords(client, [record(item, "image-" + item, { album, video: videoA })], folder)));
    assert.deepEqual(batches.map(([row]) => row.status).sort(), ["saved", "skipped"]);
    assert.equal(client.documents.size, 1);
  });
}

test("the same video can be imported once per folder album with distinct slugs", async () => {
  const client = memoryClient();
  const batches = await Promise.all(["first", "second"].map(album =>
    writeReadyRecords(client, [record(album, "image-cover", { album, video: videoA })], true)));
  assert.deepEqual(batches.map(([row]) => row.status), ["saved", "saved"]);
  assert.equal(client.documents.size, 2);
  assert.equal(new Set([...client.documents.values()].map(p => p.slug.current)).size, 2);
  const [loose] = await writeReadyRecords(client, [record("loose", "image-other", { video: videoA })], false);
  assert.equal(loose.status, "skipped");
});

test("replacing a video without changing its cover allows reimporting the original", async () => {
  const client = memoryClient();
  const [first] = await writeReadyRecords(client, [record("first", "image-cover", { video: videoA })], false);
  client.documents.get(first.id).liveVideo.asset._ref = videoB;
  const [second] = await writeReadyRecords(client, [record("second", "image-cover", { video: videoA })], false);
  assert.equal(second.status, "saved");
  assert.notEqual(first.id, second.id);
  assert.equal(client.documents.size, 2);
});
