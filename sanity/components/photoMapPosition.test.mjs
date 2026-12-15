import assert from "node:assert/strict";
import test from "node:test";
import { Patch, Transaction } from "@sanity/client";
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
  assert.deepEqual([...docs.values()].map(doc => doc.geo.visibility), ["private", "approximate", "exact", "exact"]);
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

const unlocated = { _id: "photo", assetId: "asset", date: "2026-02-03", capturedLocal: "2026-02-03T13:41:02", aiEnabled: true };
const task = {
  ...unlocated, _id: "drafts.ai-map-photo", photoId: unlocated._id, _rev: "task-rev", status: "complete",
  suggestion: { latitude: 31, longitude: 114 },
};

function reviewFixture(draft, conflict = false) {
  const { client, docs } = fixture([unlocated]);
  if (draft) docs.set("drafts.photo", { ...unlocated, _id: "drafts.photo", _rev: "draft-rev", title: "unpublished", ...draft });
  const commits = [];
  client.transaction = () => new Transaction([], client);
  client.mutate = async transaction => {
    commits.push(transaction.map(m => m.patch));
    if (conflict) throw Object.assign(Error("stale task"), { statusCode: 409 });
  };
  return { client, docs, commits };
}

test("accept one suggested point atomically with matching revisions and preserve the source of a guess", async () => {
  for (const [point, source] of [[[31, 114], "estimated"], [[31.002, 114], "manual"]]) {
    const { client, commits } = reviewFixture({});
    const geo = { latitude: point[0], longitude: point[1], visibility: "exact", source };
    await savePhotoPositions(client, [unlocated], point, "keep", batch => {
      assert.deepEqual(batch.saved.get("photo"), geo);
    }, task);
    assert.deepEqual(commits, [[
      { id: "photo", ifRevisionID: "1", set: { geo } },
      { id: "drafts.photo", ifRevisionID: "draft-rev", set: { geo } },
      { id: task._id, ifRevisionID: task._rev, set: { status: "accepted" }, unset: ["suggestion", "reason"] },
    ]]);
  }
});

test("do not accept stale suggestions or overwrite newer draft and published changes", async () => {
  for (const change of [{ assetId: "new" }, { date: "2026-02-04" }, { capturedLocal: null }, { aiEnabled: false },
    { geo: { latitude: 31, longitude: 114 } }, { geo: { visibility: "private" } }, { isHidden: true }]) {
    for (const draft of [false, true]) {
      const { client, docs, commits } = reviewFixture(draft ? change : null);
      if (!draft) Object.assign(docs.get("photo"), change);
      await savePhotoPositions(client, [unlocated], [31, 114], "keep", batch => {
        assert.deepEqual(batch.conflicts, ["photo"]);
      }, task);
      assert.equal(commits.length, 0);
    }
  }
  const { client, commits } = reviewFixture(null, true);
  await savePhotoPositions(client, [unlocated], [31, 114], "private", batch => {
    assert.deepEqual(batch.conflicts, ["photo"]);
    assert.equal(batch.saved.size, 0);
  }, task);
  assert.equal(commits[0].length, 2);
  assert.equal(commits[0][0].set.geo.visibility, "private");
});

test("a pending suggestion cannot be applied to several photos or a different photo", async () => {
  const { client, commits } = reviewFixture();
  for (const photos of [[unlocated, { _id: "other" }], [{ _id: "other" }]]) {
    await assert.rejects(savePhotoPositions(client, photos, [31, 114], "keep", () => {}, task), /逐张确认/);
  }
  assert.deepEqual(commits, []);
});
