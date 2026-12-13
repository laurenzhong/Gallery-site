import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { createClient } from "@sanity/client";
import { photoCriteria, photoPageQuery, libraryPaletteQuery, libraryFacetsQuery, libraryFields } from "../sanity/components/photoPageQuery.ts";
import { changePhotos, reviewVisibility } from "../sanity/components/libraryChanges.ts";
import { addPhotoTags } from "../sanity/components/batchPhotoTags.ts";
import { colorFamily, fingerprint, pickShortcut, selectionRange, similarGroups } from "../sanity/components/libraryReview.ts";
import { writeLibrarySelection, readLibrarySelection } from "../sanity/components/librarySelection.ts";

const ref = _ref => ({ _type: "reference", _ref });
const sample = [
  { _type: "photo", _id: "old", _rev: "a", _createdAt: "2024-02-01", date: "2024-01-02", importBatch: "old-batch",
    rating: 2, pickStatus: "hold", focalLength: "82mm", isHidden: true, aiClassification: { status: "error" } },
  { _type: "photo", _id: "new", _rev: "b", _createdAt: "2024-03-02", date: "2024-03-01", importBatch: "new-batch",
    rating: 5, pickStatus: "pick", place: ref("tokyo"), image: { asset: ref("blue") },
    aiClassification: { status: "approved" }, subjects: ["city"], altText: "路口", geo: { latitude: 0, longitude: 0 },
    camera: "Camera", iso: 100, shutter: "1/500", aperture: "f/4", focalLength: "35.5mm" },
  { _type: "photo", _id: "loose", _rev: "c", _createdAt: "2024-03-03" },
  { _type: "place", _id: "tokyo", title: "东京" },
  { _type: "sanity.imageAsset", _id: "blue", metadata: { palette: { dominant: { background: "#2155ad" } } } },
  { _type: "story", _id: "story", coverPhoto: ref("new"), title: "夜" },
  { _type: "yearbookSettings", _id: "drafts.year", covers: [ref("drafts.new")] },
  { _type: "lightClockSettings", _id: "clock", photos: [ref("new")] },
];
const read = async (query, params, dataset = sample) => (await evaluate(parse(query), { dataset, params })).get();
async function ids(filters) {
  const { focalLengths } = await read(libraryFacetsQuery, {});
  const { query, params } = photoPageQuery(photoCriteria({ search: "", ...filters, focalLengths }, "imported"), libraryFields);
  return (await read(query, params)).rows.map(row => row._id);
}

test("smart albums apply dates, focal range, rating, place, colour and workbench filters before paging", async () => {
  const palette = await read(libraryPaletteQuery, {});
  assert.deepEqual(palette, ["#2155ad"]);
  assert.equal(colorFamily(palette[0]), "blue");
  assert.equal(colorFamily("#F2F2F2"), "neutral");
  assert.deepEqual(await ids({ batch: "latest" }), ["new"]);
  assert.deepEqual(await ids({ batch: "old-batch", ai: "error", visibility: "hidden" }), ["old"]);
  assert.deepEqual(await ids({ stars: "4", pick: "pick", places: ["东京"], color: "blue", palette,
    minFocal: "35", maxFocal: "36", fromDate: "2024-02-28", toDate: "2024-03-01" }), ["new"]);
  assert.deepEqual(await ids({ minFocal: "70" }), ["old"]);
  assert.deepEqual(await ids({ stars: "0", ai: "none", pick: "none" }), ["loose"]);
  assert.deepEqual(await ids({ missing: "date" }), ["loose"]);
  for (const missing of ["metadata", "gps", "camera", "place", "tags", "alt"]) {
    assert.deepEqual(await ids({ missing }), ["loose", "old"]);
  }
  assert.deepEqual(await ids({ color: "red", palette: [] }), []);
  assert.deepEqual(await ids({ ai: 'error" || true' }), []);
});

test("visual fingerprints group close thumbnails or identical assets; colour separates unrelated frames", () => {
  const solid = value => fingerprint(new Uint8ClampedArray(9 * 8 * 4).fill(value));
  assert.deepEqual(similarGroups([
    { id: "a", url: "a", hash: solid(24) }, { id: "b", url: "b", hash: solid(29) },
    { id: "white", url: "c", hash: solid(200) }, { id: "copy", url: "c" }, { id: "broken", url: "d" },
  ]), [["a", "b"], ["white", "copy"]]);
});

test("selection spans loaded pages in both directions, keyboard marks never delete or hide, AI handoff deduplicates", () => {
  const rows = Array.from({ length: 70 }, (_, i) => ({ _id: String(i) }));
  assert.deepEqual(selectionRange(rows, "50", "46").map(p => p._id), ["46", "47", "48", "49", "50"]);
  assert.deepEqual(selectionRange(rows, "missing", "46"), [rows[46]]);
  assert.deepEqual(pickShortcut("X"), { pickStatus: "reject" });
  assert.deepEqual(pickShortcut("p"), { pickStatus: "pick" });
  assert.deepEqual(pickShortcut("u"), { pickStatus: "hold" });
  assert.deepEqual(pickShortcut("0"), { rating: null });
  assert.deepEqual(pickShortcut("5"), { rating: 5 });
  assert.equal(pickShortcut("9"), undefined);
  writeLibrarySelection(["a", "a", "b"]);
  assert.deepEqual(readLibrarySelection(), ["a", "b"]);
});

function fixture() {
  const sdk = createClient({ projectId: "fixture", dataset: "test", apiVersion: "2025-02-19", useCdn: false });
  const docs = structuredClone(sample);
  const doc = id => docs.find(row => row._id === id);
  let revision = 0;
  const writer = {
    withConfig: () => writer, fetch: async (query, params) => read(query, params, docs),
    transaction() {
      const tx = sdk.transaction();
      tx.commit = async () => {
        const patches = tx.serialize().map(m => m.patch);
        for (const patch of patches) {
          const row = doc(patch.id);
          assert.equal(patch.ifRevisionID, row._rev);
          for (const key of patch.unset ?? []) delete row[key];
          Object.assign(row, patch.set ?? {}, { _rev: String(++revision) });
        }
      };
      return tx;
    },
  };
  return { writer, doc };
}

test("hide preview attributes draft and published references per photo and skips stale targets", async () => {
  const { writer, doc } = fixture();
  const rows = await reviewVisibility(writer, ["new", "loose"], new AbortController().signal);
  assert.deepEqual(rows.find(row => row._id === "new").sources.map(row => row._id), ["story", "drafts.year", "clock"]);
  const safe = rows.filter(row => !row.sources.length);
  assert.deepEqual(safe.map(row => row._id), ["loose"]);
  doc("new")._rev = "edited";
  const result = await changePhotos(writer, ["new", "loose"], { isHidden: true }, rows);
  assert.deepEqual(result.conflicts, ["new"]);
  assert.equal(doc("new").isHidden, undefined);
  assert.equal(doc("loose").isHidden, true);
  await changePhotos(writer, ["loose"], result.changes);
  assert.equal(Object.hasOwn(doc("loose"), "isHidden"), false);
  const approved = await reviewVisibility(writer, ["loose"], new AbortController().signal);
  doc("story").coverPhoto = ref("loose");
  const added = await changePhotos(writer, ["loose"], { isHidden: true }, approved);
  assert.deepEqual(added.conflicts, ["loose"]);
  assert.equal(doc("loose").isHidden, undefined);
  await assert.rejects(reviewVisibility(writer, ["gone"], new AbortController().signal));
});

test("undo restores untouched fields only and preserves concurrent changes and failed ids", async () => {
  const { writer, doc } = fixture();
  const result = await changePhotos(writer, ["new", "old", "loose", "gone"], { rating: 2 });
  assert.equal(result.unchanged, 1);
  assert.deepEqual(result.failed, ["gone"]);
  doc("new").caption = "保留手工编辑";
  doc("new")._rev = "updated";
  doc("loose").rating = 4;
  const undo = await changePhotos(writer, ["new", "loose"], result.changes);
  assert.deepEqual(undo.conflicts, ["loose"]);
  assert.equal(doc("loose").rating, 4);
  assert.equal(doc("new").rating, 5);
  assert.equal(doc("new").caption, "保留手工编辑");
  const tags = [];
  await addPhotoTags(writer, ["new"], { subjects: ["road"] }, tags);
  assert.deepEqual(doc("new").subjects, ["city", "road"]);
  await changePhotos(writer, ["new"], tags);
  assert.deepEqual(doc("new").subjects, ["city"]);
});
