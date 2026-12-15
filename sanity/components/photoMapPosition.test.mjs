import assert from "node:assert/strict";
import test from "node:test";
import { Patch } from "@sanity/client";
import { photoCoordinate, reusablePoint, savePhotoPositions } from "./photoMapPosition.ts";

function fixture(photos) {
  const docs = new Map(photos.map(photo => [photo._id, { ...structuredClone(photo), _rev: "1" }]));
  const attempts = [], failures = new Set(), conflicts = new Set();
  const client = {
    async fetch(query, { ids }) {
      return ids.map(id => docs.get(id)).filter(Boolean);
    },
    patch(id) { return new Patch(id, {}, client); },
    async mutate({ patch }) {
      const doc = docs.get(patch.id);
      attempts.push(patch.id);
      assert.equal(patch.ifRevisionID, doc._rev);
      assert.deepEqual(Object.keys(patch.set), ["geo"]);
      if (conflicts.has(patch.id)) throw Object.assign(Error("updated"), { statusCode: 409 });
      if (failures.has(patch.id)) throw Error("temporary failure");
      Object.assign(doc, patch.set);
    },
  };
  return { docs, attempts, client, failures, conflicts };
}

test("same point, distinct visibility, preserving hidden photos, captions and per-photo metadata", async () => {
  const photos = [
    { _id: "a", geo: { visibility: "private" }, isHidden: true, location: "京都" },
    { _id: "b", geo: { latitude: 12, longitude: 45, visibility: "approximate", accuracyM: 30 } },
    { _id: "c", location: "22, 114" },
    { _id: "d" },
  ];
  const { client, docs, attempts } = fixture(photos);
  await savePhotoPositions(client, [...photos, photos[0]], [0, 0], "keep", () => {});
  assert.equal(attempts.length, 4);
  for (const doc of docs.values()) assert.deepEqual(photoCoordinate(doc), [0, 0]);
  assert.deepEqual([...docs.values()].map(doc => doc.geo.visibility), ["private", "approximate", "exact", "approximate"]);
  assert.equal(docs.get("a").isHidden, true);
  assert.equal(docs.get("a").location, "京都");
  assert.equal(docs.get("b").geo.source, "estimated");
  assert.equal(docs.get("b").geo.accuracyM, undefined);
});

test("a precision-only update retains the original EXIF point, accuracy and source", async () => {
  const photos = [{ _id: "a", geo: { latitude: 51.234, longitude: -2.121, accuracyM: 5, source: "exif" } }];
  const { client, docs } = fixture(photos);
  await savePhotoPositions(client, photos, undefined, "approximate", () => {});
  assert.deepEqual(docs.get("a").geo, { ...photos[0].geo, visibility: "approximate" });
});

test("skip concurrent edits and missing photos, retry only transient failures in groups of four", async () => {
  const photos = Array.from({length: 13}, (_, i) => ({ _id: String(i), geo: { visibility: "approximate" } }));
  const { client, attempts, docs, failures, conflicts } = fixture(photos);
  docs.get("1").geo.visibility = "private";
  docs.delete("2");
  conflicts.add("5");
  failures.add("8");
  const batches = [];
  await savePhotoPositions(client, photos, [34.9947, 135.78], "exact", batch => batches.push(batch));
  assert.equal(batches.length, 4);
  assert.deepEqual(batches.flatMap(batch => batch.conflicts), ["1", "2", "5"]);
  assert.equal(docs.get("1").geo.visibility, "private");
  assert.equal(docs.get("5").geo.latitude, undefined);
  assert.equal(batches.reduce((sum, batch) => sum + batch.saved.size, 0), 9);
  const retry = batches.flatMap(batch => batch.failed);
  assert.deepEqual(retry, ["8"]);
  failures.clear();
  const before = attempts.length;
  await savePhotoPositions(client, photos.filter(p => retry.includes(p._id)), [34.9947, 135.78], "exact", () => {});
  assert.deepEqual(attempts.slice(before), ["8"]);
});

test("a library suggestion never copies hidden, private or unrounded approximate points", () => {
  const geo = { latitude: 34.9951, longitude: 135.7849 };
  assert.equal(reusablePoint({ _id: "a", geo, isHidden: true }), undefined);
  assert.equal(reusablePoint({ _id: "a", geo: { ...geo, visibility: "private" } }), undefined);
  assert.deepEqual(reusablePoint({ _id: "a", geo: { ...geo, visibility: "approximate" } }), [35, 135.78]);
  assert.deepEqual(reusablePoint({ _id: "a", geo }), [34.9951, 135.7849]);
});

test("detect concurrent publication before applying an editor's choice", async () => {
  const photos = [{ _id: "a", isHidden: true }];
  const { client, docs, attempts } = fixture(photos);
  docs.get("a").isHidden = false;
  await savePhotoPositions(client, photos, [22, 114], "exact", batch => {
    assert.deepEqual(batch.conflicts, ["a"]);
  });
  assert.deepEqual(attempts, []);
});

test("invalid and missing coordinates never reach the CMS", async () => {
  const photos = [{ _id: "a" }];
  const { client, attempts } = fixture(photos);
  for (const invalid of [[91, 0], [0, 181], [-Infinity, 1], [NaN, 1], undefined]) {
    await assert.rejects(savePhotoPositions(client, photos, invalid, "exact", () => {}), /有效位置/);
  }
  assert.deepEqual(attempts, []);
});
