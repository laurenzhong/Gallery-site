import test from "node:test";
import assert from "node:assert/strict";
import { evaluate, parse } from "groq-js";
import {
  makeEdition,
  makeStory,
  rankCandidates,
  remainingCandidates,
  creationExpired,
} from "../sanity/components/creationDrafts.ts";
import { restoreFields, snapshot, versionDiff } from "../sanity/components/versionHistory.ts";
import { textPaths } from "../sanity/components/previewMatch.ts";
import { aiContext } from "../server/photo-ai-policy.mjs";
import { createProposal, parseCreation } from "../server/gallery-creation.mjs";

test("multi-photo requests require a recent private document, current consent and validated positions", async () => {
  const runId = crypto.randomUUID();
  const id = "drafts.studio-creation-" + runId;
  const request = {
    _id: id,
    runId,
    _type: "galleryCreationRequest",
    mode: "story",
    ids: ["a", "b"],
    selectedRevisions: ["r", "r"],
    _updatedAt: new Date().toISOString(),
    consent: true,
    status: "queued",
  };
  const docs = [
    request,
    ...["a", "b"].flatMap(key => [
      {
        _id: key,
        _rev: "r",
        _type: "photo",
        image: { asset: { _type: "reference", _ref: "asset-" + key } },
        location: "private-coordinates",
        spot: "private-location",
        geo: { visibility: "private" },
      },
      {
        _id: "asset-" + key,
        _type: "sanity.imageAsset",
        url: "https://cdn.sanity.io/images/test/" + key + ".jpg",
      },
    ]),
  ];
  const call = () => createProposal({ id, runId }, "test", services);
  let calls = 0,
    finished;
  const services = {
    query: async (q, params) => (await evaluate(parse(q), { dataset: docs, params })).get(),
    claim: async () => result => {
      finished = result;
    },
    imageUrl: s => s,
    context: aiContext,
    ask: (route, req, parseResult) => {
      calls++;
      assert.doesNotMatch(JSON.stringify(req), /private-|SanityToken/);
      assert.equal(req.input[0].content.filter(c => c.type === "input_image").length, 2);
      return { ...parseResult({ title: "两幅照片", excerpt: "摘要", body: ["手记内容"], cover: 2 }), model: route.model };
    },
  };
  assert.deepEqual(await call(), { status: "complete" });
  const draft = makeStory(request, JSON.parse(finished.proposal));
  assert.equal(draft._id, "drafts.series-" + runId);
  assert.equal(draft.coverPhoto._ref, "b");
  assert.equal(draft.relatedPhotos[0]._ref, "a");
  assert.equal(draft.body[0].children[0].text, "手记内容");
  assert.equal(draft.aiModel, JSON.parse(finished.proposal).model);
  assert.ok(draft.aiModel);
  docs[1].aiEnabled = false;
  assert.equal((await call()).status, "error");
  docs[1].aiEnabled = true;
  docs[3].image.asset._ref = "asset-a";
  assert.equal((await call()).status, "error");
  docs[3].image.asset._ref = "asset-b";
  docs[1]._rev = "replaced";
  assert.equal((await call()).status, "error");
  docs[1]._rev = "r";
  docs.push({ _id: "drafts.a", _type: "photo", aiEnabled: false });
  assert.equal((await call()).status, "error");
  request.consent = false;
  assert.equal(await call(), null);
  request.consent = true;
  request._updatedAt = "2020-01-01T00:00:00Z";
  assert.equal(await call(), null);
  assert.equal(calls, 1);
});

test("curation preserves order and rejects invented IDs, duplicate assets and empty proposals", () => {
  const photos = ["a", "b", "c"].map((_id, i) => ({
    _id,
    asset: i === 2 ? "a" : _id,
    hash: i === 2 ? "a" : _id,
    title: i ? "风景" : "蓝色",
  }));
  const raw = {
    title: "蓝色",
    english: "Blue",
    excerpt: "海边",
    cover: 2,
    chapters: [{ title: "一", frames: [2, 3, 1] }],
  };
  const proposal = parseCreation("exhibition", raw, photos);
  const result = makeEdition({ runId: crypto.randomUUID(), ids: photos.map(p => p._id) }, proposal);
  assert.equal(result.isHidden, true);
  assert.deepEqual(
    result.chapters[0].frames.map(p => p._ref),
    ["b", "c"]
  );
  assert.equal(rankCandidates(photos, "蓝色").length, 2);
  assert.equal(rankCandidates(photos, "蓝色")[0]._id, "a");
  assert.deepEqual(
    remainingCandidates(photos, ["a"], rankCandidates(photos, "风景")).map(p => p._id),
    ["b"]
  );
  assert.equal(
    creationExpired({ status: "queued", _updatedAt: "2026-01-01T00:00:00Z" }, Date.parse("2026-01-01T00:03:01Z")),
    true
  );
  assert.throws(() => parseCreation("exhibition", { ...raw, cover: 0 }, photos));
  assert.throws(() => parseCreation("exhibition", { ...raw, chapters: [] }, photos));
});

test("snapshots are private, page-bound, preserve reference keys and omit internal fields", () => {
  const doc = {
    _id: "drafts.pageContent-home",
    _type: "pageContent",
    _rev: "r1",
    pageKey: "home",
    title: "蓝色",
    sections: [{ _key: "a", title: "清晨", photos: [{ _ref: "blue" }, { _ref: "red" }] }],
  };
  const saved = snapshot("pageContent-home", doc, "冬季");
  assert.match(saved._id, /^drafts\.gallery-snapshot-/);
  const changed = {
    ...doc,
    caption: "春季",
    sections: [{ ...doc.sections[0], photos: [{ _ref: "red" }, { _ref: "green" }, { _ref: "blue" }] }],
  };
  const restore = restoreFields(saved, saved.sourceId, changed);
  assert.equal(restore.set._rev, undefined);
  assert.equal(restore.set.sections[0]._key, "a");
  assert.deepEqual(restore.unset, ["caption"]);
  assert.throws(() => restoreFields(saved, "pageContent-about", changed));
  assert.throws(() => restoreFields({ ...saved, body: '{"_id":"x"}' }, saved.sourceId, changed));
  const diff = versionDiff(doc, changed);
  assert.deepEqual(diff.added, ["green"]);
  assert.deepEqual(diff.moved, ["red", "blue"]);
  assert.deepEqual(textPaths(doc, " 清晨 "), ['sections[_key=="a"].title']);
  assert.deepEqual(textPaths(doc, "_rev"), []);
});
