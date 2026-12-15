import assert from "node:assert/strict";
import test from "node:test";
import { Patch, Transaction } from "@sanity/client";
import { evaluate, parse } from "groq-js";
import { photoCoordinate, reusablePoint, saveMapSuggestions, savePhotoPositions, saveShootingPositions } from "./photoMapPosition.ts";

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

test("using a search estimate keeps its origin even when the map displays the exact pin", async () => {
  const photos = [{ _id: "photo" }];
  const { client, docs } = fixture(photos);
  await savePhotoPositions(client, photos, [31, 114], "exact", () => {}, undefined, true);
  assert.deepEqual(docs.get("photo").geo, { latitude: 31, longitude: 114, source: "estimated", visibility: "exact" });
});

test("visual preview only saves supported photos, protects a replaced image and keeps per-photo edits", async () => {
  const photos = ["a", "b", "c", "d"].map(_id => ({ _id, assetId: "image-" + _id }));
  const { client, attempts, docs } = fixture(photos);
  docs.get("c").assetId = "different";
  const batches = [];
  const pins = new Map([
    ["a", { point: [22.358285, 114.3773846], estimated: true }],
    ["b", { point: [22.35824, 114.37751] }],
    ["c", { point: [22.358285, 114.3773846], estimated: true }],
  ]);
  await saveShootingPositions(client, photos, pins, "keep", batch => batches.push(batch));
  assert.deepEqual(attempts, ["a", "b"]);
  assert.deepEqual(batches[0].conflicts, ["c"]);
  assert.equal(docs.get("a").geo.source, "estimated");
  assert.equal(docs.get("b").geo.source, "manual");
  assert.deepEqual(photoCoordinate(docs.get("b")), pins.get("b").point);
  assert.equal(docs.get("d").geo, undefined);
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
  runId: "run-1", suggestion: { latitude: 31, longitude: 114, confidence: "medium" },
};

function reviewFixture(draft, conflict = false) {
  const { client, docs } = fixture([unlocated]);
  docs.set(task._id, structuredClone(task));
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

function batchFixture(count) {
  const items = Array.from({ length: count }, (_, i) => {
    const photo = {
      ...unlocated, _id: "p" + i, assetId: "asset-" + i, isHidden: i === 1,
      geo: { visibility: ["exact", "private", "approximate"][i % 3] },
    };
    const review = {
      ...task, _id: "drafts.ai-map-" + photo._id, _rev: "r" + i, runId: "run" + i,
      assetId: photo.assetId, photoId: photo._id, suggestion: { latitude: i, longitude: -i, confidence: "high" },
    };
    return { photo, review, point: [i, -i] };
  });
  const { client, docs, commits } = reviewFixture();
  docs.clear();
  for (const { photo, review } of items) {
    docs.set(photo._id, { ...structuredClone(photo), _type: "photo", _rev: "p-" + photo._id,
      image: { asset: { _ref: photo.assetId } } });
    docs.set(review._id, { ...structuredClone(review), _type: "photoLocationRequest" });
  }
  const reads = [];
  client.fetch = async (query, params, options) => {
    reads.push({ ...params, ...options });
    return (await evaluate(parse(query), { dataset: [...docs.values()].reverse(), params })).get();
  };
  const batches = [];
  const save = async (entries = items, choice = "keep") => {
    batches.length = 0;
    await saveMapSuggestions(client, entries, choice, batch => batches.push(batch));
    return {
      saved: new Map(batches.flatMap(batch => [...batch.saved])),
      conflicts: batches.flatMap(batch => batch.conflicts),
      failed: batches.flatMap(batch => batch.failed),
    };
  };
  return { items, client, reads, docs, commits, batches, save };
}

test("a group confirms its own points, adjustments, privacy and matching drafts independently", async () => {
  const { items, reads, docs, commits, save } = batchFixture(4);
  items[1].point = [35.35, 112.8];
  items[2].point = [10, 20];
  docs.set("drafts.p1", { ...docs.get("p1"), _id: "drafts.p1", _rev: "draft", title: "unpublished" });
  const { saved, conflicts, failed } = await save();
  assert.deepEqual([failed, conflicts], [[], []]);
  assert.deepEqual(reads, [{
    ids: items.flatMap(({ photo, review }) => [photo._id, "drafts." + photo._id, review._id]),
    perspective: "raw", useCdn: false,
  }]);
  assert.equal(commits.length, 4);
  for (const [i, { photo, point, review }] of items.entries()) {
    const geo = { latitude: point[0], longitude: point[1], visibility: photo.geo.visibility,
      source: i === 1 ? "manual" : "estimated" };
    assert.deepEqual(saved.get(photo._id), geo);
    assert.deepEqual(commits[i], [
      { id: photo._id, ifRevisionID: "p-" + photo._id, set: { geo } },
      ...(i === 1 ? [{ id: "drafts.p1", ifRevisionID: "draft", set: { geo } }] : []),
      { id: review._id, ifRevisionID: review._rev, set: { status: "accepted" }, unset: ["suggestion", "reason"] },
    ]);
  }
});

test("stale jobs, conflicting drafts and replaced or newly positioned photos only block their own writes", async () => {
  const { docs, commits, save } = batchFixture(12);
  const job = i => docs.get("drafts.ai-map-p" + i);
  job(0)._rev = "updated";
  job(1).status = "dismissed";
  job(2).runId = "new-run";
  job(3).suggestion.longitude = 24;
  job(4).photoId = "p11";
  docs.delete("drafts.ai-map-p5");
  docs.get("p6").image.asset._ref = "replaced";
  docs.get("p7").location = "30, 109";
  docs.set("drafts.p8", { ...docs.get("p8"), _id: "drafts.p8", aiEnabled: false });
  docs.set("drafts.p9", { ...docs.get("p9"), _id: "drafts.p9", geo: { visibility: "private" } });
  job(10).capturedLocal = null;
  const { conflicts, failed, saved } = await save();
  assert.deepEqual(conflicts, Array.from({ length: 11 }, (_, i) => "p" + i));
  assert.deepEqual(failed, []);
  assert.deepEqual([...saved.keys()], ["p11"]);
  assert.deepEqual(commits.map(group => group[0].id), ["p11"]);
});

test("duplicate, missing, mismatched and invalid suggestions cannot become manual writes", async () => {
  const { items, commits, save } = batchFixture(7);
  items.push({ ...items[0], point: [1, 2] });
  items[1].review = items[0].review;
  items[2].review = undefined;
  items[3].point = undefined;
  items[4].point = [91, 180];
  items[5].review.status = "queued";
  const { conflicts, failed, saved } = await save(items, "private");
  assert.deepEqual(conflicts.sort(), ["p0", "p1", "p2", "p3", "p4", "p5"]);
  assert.deepEqual(failed, []);
  assert.deepEqual([...saved.keys()], ["p6"]);
  assert.equal(saved.get("p6").visibility, "private");
  assert.deepEqual(commits.map(group => group[0].id), ["p6"]);
});

test("read at most forty suggestions, write at most four at once and retry only transient failures", async () => {
  const { client, items, reads, commits, save, batches } = batchFixture(45);
  let peak = 0, active = 0, retry = false;
  const mutate = client.mutate;
  client.mutate = async tx => {
    const id = tx[0].patch.id;
    active++;
    peak = Math.max(active, peak);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (id === "p38" || id === "p40") throw Object.assign(Error("stale"), { statusCode: id === "p38" ? 404 : 409 });
    if (!retry && id === "p41") throw Error("network");
    await mutate(tx);
  };
  const { conflicts, failed, saved } = await save();
  assert.equal(peak, 4);
  assert.deepEqual(reads.map(row => row.ids.length), [120, 15]);
  assert.equal(batches.length, 12);
  assert.deepEqual(conflicts, ["p38", "p40"]);
  assert.deepEqual(failed, ["p41"]);
  assert.equal(saved.size, 42);
  retry = true;
  const result = await save(items.filter(item => failed.includes(item.photo._id)));
  assert.deepEqual([...result.saved.keys()], ["p41"]);
  assert.equal(commits.length, 43);
});

test("a failed group read leaves its tasks untouched and continues to the next group", async () => {
  const { client, commits, save } = batchFixture(41);
  const fetch = client.fetch;
  client.fetch = async () => {
    client.fetch = fetch;
    throw Error("temporary read failure");
  };
  const { failed, saved } = await save();
  assert.equal(failed.length, 40);
  assert.deepEqual([...saved.keys()], ["p40"]);
  assert.deepEqual(commits.map(group => group[0].id), ["p40"]);
});
