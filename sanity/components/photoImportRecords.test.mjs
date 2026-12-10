import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { evaluate, parse } from "groq-js";
import { writeReadyRecords } from "./photoImportRecords.ts";
import { matchesPhotoSlug, photoPath } from "../../src/lib/routes.ts";
import { cmsPhotosQuery } from "../../src/lib/cmsQueries.ts";

function record(itemId, asset, { index = 0, name = "shared", album } = {}) {
  return {
    index,
    alternateSlug: name + "-" + itemId,
    photo: {
      _type: "photo", _id: itemId, sourceFilename: name + ".jpg",
      image: { asset: { _type: "reference", _ref: asset } },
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
