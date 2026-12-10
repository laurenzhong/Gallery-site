import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, parse } from "groq-js";
import { createClient } from "@sanity/client";
import { addPhotoTags } from "../sanity/components/batchPhotoTags.ts";
import { filenamePhotoPages } from "../sanity/components/filenamePhotoPages.ts";
import { photoCriteria, photoPageQuery, libraryFields, pickerFields, libraryFacetsQuery } from "../sanity/components/photoPageQuery.ts";

const dataset = Array.from({ length: 113 }, (_, n) => ({
  _type: "photo", _id: `p-${String(n).padStart(3, "0")}`, _createdAt: n % 2 ? "2024-05-01" : "2024-05-02",
  title: n === 112 ? "Remote match" : "Photo", sortOrder: n % 7 || undefined, date: n % 5 ? "2024-04-03" : undefined,
  sourceFilename: `DSC_${1000+n}.jpg`, dimensions: { width: 30, height: 20 },
  subjects: n === 112 ? ["flower"] : [], conditions: ["sunrise"], album: { _ref: "album-a", _type: "reference" },
})).concat([{ _type: "album", _id: "album-a", title: "山野" }]);
async function read(query, params) { return (await evaluate(parse(query), { dataset, params })).get(); }

test("each Studio ordering paginates tied and missing values without losing or repeating a photo", async () => {
  for (const order of ["imported", "captured", "sortOrder"]) {
    const criteria = photoCriteria({ search: "" }, order);
    const all = [];
    let cursor;
    do {
      const { query, params } = photoPageQuery(criteria, pickerFields, cursor);
      const page = await read(query, params);
      assert(page.rows.length <= 48);
      if (!cursor) assert.equal(page.total, 113);
      all.push(...page.rows.map(row => row._id));
      cursor = page.rows.length === 48 ? page.rows.at(-1) : undefined;
    } while (cursor);
    assert.equal(all.length, 113);
    assert.equal(new Set(all).size, 113);
  }
});

test("explicit filename order keeps numeric and case-equivalent names together across a page boundary", async () => {
  const names = ["IMG_10.jpg", "IMG_2.jpg", "img_2.jpg", "IMG_1.jpg", "山野3.jpg", "山野11.jpg"];
  const photos = dataset.filter(doc => doc._type === "photo").map((doc, i) => ({ ...doc,
    sourceFilename: i < 60 ? names[i % 2 + 1] : names[i % names.length], title: i === 111 ? "ＡbＣ" : doc.title,
  }));
  const client = { fetch: async (q, params) => (await evaluate(parse(q), { dataset: photos, params })).get() };
  const criteria = photoCriteria({ search: "" }, "filename");
  const load = filenamePhotoPages(client, criteria, "title", "published");
  const results = [];
  let cursor;
  do {
    const page = await load(cursor, new AbortController().signal);
    assert(page.rows.length <= 48);
    results.push(...page.rows);
    cursor = page.rows.length === 48 ? page.rows.at(-1) : undefined;
  } while (cursor);
  const compare = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" }).compare;
  const expected = [...photos].sort((a, b) => compare(a.sourceFilename, b.sourceFilename)
    || b._createdAt.localeCompare(a._createdAt) || a._id.localeCompare(b._id));
  assert.deepEqual(results.map(p => p._id), expected.map(p => p._id));
  const search = photoPageQuery(photoCriteria({ search: "abc" }, "imported"), "title");
  assert.deepEqual((await client.fetch(search.query, search.params)).rows.map(p => p.title), ["ＡbＣ"]);
});

test("substring, Chinese tag, aspect ratio and multi-field filters search the entire library", async () => {
  const filter = { search: "MoTe 花朵 3:2", album: "album-a", subjects: ["flower"], conditions: ["sunrise"], orientation: "landscape" };
  const { query, params } = photoPageQuery(photoCriteria(filter, "imported"), libraryFields);
  const page = await read(query, params);
  assert.deepEqual(page.rows.map(row => row._id), ["p-112"]);
  const facets = await read(libraryFacetsQuery, {});
  assert.equal(facets.total, 113);
  assert.equal(facets.landscape, 113);
  assert.equal(facets.albums[0].count, 113);
});

test("revision-guarded tag additions preserve concurrent edits and count each outcome once", async () => {
  const sdk = createClient({ projectId: "fixture", dataset: "test", apiVersion: "2025-02-19", useCdn: false });
  const docs = new Map([
    ["a", { _id: "a", _rev: "1", subjects: ["flower"] }],
    ["b", { _id: "b", _rev: "1", subjects: ["sky", "road", "flower", "ocean", "mountain"] }],
    ["c", { _id: "c", _rev: "1", subjects: ["city"] }],
  ]);
  let commits = 0;
  const writer = {
    withConfig: () => writer,
    fetch: async (_query, { ids }) => structuredClone(ids.flatMap(id => docs.has(id) ? [docs.get(id)] : [])),
    transaction() {
      const tx = sdk.transaction();
      tx.commit = async () => {
        if (++commits === 1) docs.set("a", { _id: "a", _rev: "2", subjects: ["flower", "mountain"] });
        const mutations = tx.serialize().map(m => m.patch);
        for (const p of mutations) if (docs.get(p.id)._rev !== p.ifRevisionID) throw Object.assign(new Error("conflict"), { statusCode: 409 });
        for (const p of mutations) Object.assign(docs.get(p.id), p.set, { _rev: "3" });
      };
      return tx;
    },
  };
  const result = await addPhotoTags(writer, ["a", "b", "c", "deleted"], { subjects: ["city"] });
  assert.deepEqual(result, { changed: 1, full: 1, existing: 1, failed: ["deleted"] });
  assert.equal(commits, 2);
  assert.deepEqual(docs.get("a").subjects, ["flower", "mountain", "city"]);
  assert.equal(docs.get("b").subjects.length, 5);
  const repeat = await addPhotoTags(writer, ["a"], { subjects: ["city"] });
  assert.equal(repeat.existing, 1);
  assert.equal(commits, 2);
});
