import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Patch } from "@sanity/client";
import { evaluate, parse } from "groq-js";
import {
  dismissMapSuggestion, matchingSuggestion, readMapSuggestions, requestMapSuggestion,
} from "./mapSuggestionRequest.ts";

const photoId = "coast-01";
const id = "drafts.ai-map-" + photoId;
const assetId = "image-" + "a".repeat(40) + "-1200x800-jpg";
const date = "2025-06-12";
const capturedLocal = date + "T11:15:10";
const candidate = { _id: photoId, assetId, date, capturedLocal, aiEnabled: true };
const point = { latitude: 0, longitude: 0, confidence: "medium", capturedAt: capturedLocal, referenceId: "pier", referenceCount: 2 };
const task = (status, fields) => ({
  _type: "photoLocationRequest", _id: id, _rev: randomUUID(), _updatedAt: new Date().toISOString(),
  photoId, assetId, date, capturedLocal, runId: randomUUID(), status, ...fields,
});

function setup(t, job) {
  const photo = {
    _type: "photo", _id: photoId, date, capturedLocal, aiEnabled: true, title: "海岸",
    image: { asset: { _type: "reference", _ref: assetId } }, geo: { visibility: "private" }, location: "拍摄地",
  };
  const state = { job, docs: [photo], requests: [], reads: [], writes: [], available: true };
  function write(doc, revision) {
    if (state.denied) throw Object.assign(Error("permission denied"), { statusCode: 403 });
    if (state.job ? !revision || revision !== state.job._rev : revision !== undefined) {
      throw Object.assign(Error("conflict"), { statusCode: 409 });
    }
    state.job = { ...doc, _rev: randomUUID(), _updatedAt: new Date().toISOString() };
    state.writes.push(structuredClone(state.job));
  }
  state.client = {
    async fetch(query, params, options) {
      state.reads.push(options);
      const dataset = structuredClone(state.job ? [...state.docs, state.job] : state.docs);
      return (await evaluate(parse(query), { dataset, params })).get();
    },
    async create(doc) { write(doc); },
    patch(target) { return new Patch(target, {}, state.client); },
    async mutate({ patch }) {
      assert.equal(patch.id, id);
      const next = { ...state.job, ...patch.set };
      for (const field of patch.unset ?? []) delete next[field];
      write(next, patch.ifRevisionID);
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    state.requests.push({ url, ...options });
    if (options.method === "HEAD") return new Response(null, { status: state.available ? 204 : 503 });
    if (state.respond) return state.respond();
    state.job = { ...state.job, _rev: randomUUID(), status: "complete", suggestion: point, reason: "同日拍摄" };
    return Response.json({ status: "complete" });
  });
  return state;
}

test("match the current photo, asset, local capture time and valid coordinates, including zero", () => {
  const job = task("complete", { suggestion: point });
  assert.equal(matchingSuggestion(candidate, job), job);
  assert.equal(matchingSuggestion(candidate), undefined);
  for (const patch of [{ _id: "published" }, { photoId: "other" }, { assetId: "replaced" },
    { date: "2025-06-13" }, { capturedLocal: date + "T11:16:10" }, { suggestion: undefined }]) {
    assert.equal(matchingSuggestion(candidate, { ...job, ...patch }), undefined);
  }
  for (const patch of [{ latitude: -91 }, { longitude: 181 }, { longitude: NaN }, { latitude: "12" }, { confidence: "unknown" }]) {
    assert.equal(matchingSuggestion(candidate, { ...job, suggestion: { ...point, ...patch } }), undefined);
  }
  for (const patch of [{ assetId: null }, { aiEnabled: false }, { location: "22.5，114.3" }, { geo: point }]) {
    assert.equal(matchingSuggestion({ ...candidate, ...patch }, job), undefined);
  }
});

test("the review list reads private raw drafts only and excludes dismissed and accepted tasks", async t => {
  const state = setup(t, task("complete", { suggestion: point }));
  for (const [photoId, status] of [["skip", "dismissed"], ["saved", "accepted"], ["wait", "processing"]]) {
    state.docs.push(task(status, { photoId, _id: "drafts.ai-map-" + photoId }));
  }
  state.docs.push(task("complete", { photoId: "public", _id: "ai-map-public" }),
    task("complete", { photoId: "other", _id: "drafts.ai-map-other", _type: "photoStoryRequest" }));
  const jobs = await readMapSuggestions(state.client);
  assert.deepEqual([...jobs.keys()].sort(), [photoId, "wait"]);
  assert.deepEqual(jobs.get(photoId).suggestion, point);
  assert.equal(jobs.get(photoId)._rev, state.job._rev);
  assert.deepEqual(state.reads, [{ perspective: "raw", useCdn: false }]);
  assert.equal(state.writes.length + state.requests.length, 0);
});

test("two editors create or refresh just one private job, posting only the one-time identifiers", async t => {
  const state = setup(t);
  const original = structuredClone(state.docs);
  for (const refresh of [false, true]) {
    const results = await Promise.all([1, 2].map(() => requestMapSuggestion(state.client, photoId, { refresh })));
    assert.ok(results.some(item => item.status === "complete"));
    const attempts = state.requests.length;
    assert.deepEqual(await requestMapSuggestion(state.client, photoId), { status: "complete" });
    assert.equal(state.requests.length, attempts);
  }
  assert.deepEqual(state.docs, original);
  assert.equal(state.writes.length, 2);
  assert.notEqual(state.writes[0].runId, state.writes[1].runId);
  assert.ok(state.reads.every(r => r.perspective === "raw" && r.useCdn === false));
  assert.ok(state.requests.every(r => r.url === "/api/photo-ai" && r.redirect === "error" &&
    r.cache === "no-store" && r.signal instanceof AbortSignal));
  const posts = state.requests.filter(r => r.method === "POST");
  assert.equal(posts.length, 2);
  for (const [i, { runId, _rev, _updatedAt, ...doc }] of state.writes.entries()) {
    assert.ok(_rev && _updatedAt);
    assert.match(runId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.deepEqual(doc, { _id: id, _type: "photoLocationRequest", status: "queued", photoId, assetId, date, capturedLocal });
    assert.deepEqual(JSON.parse(posts[i].body), { action: "suggestMapLocation", id, runId });
  }
});

test("invalid IDs, disabled AI, existing points and mismatching drafts veto even cached suggestions", async t => {
  const state = setup(t, task("complete", { suggestion: point }));
  for (const bad of ["", "drafts.photo", "versions.x.photo", "a..b", "a.", "x".repeat(114), "a/b"]) {
    assert.equal((await requestMapSuggestion(state.client, bad)).status, "error");
  }
  assert.equal(state.reads.length, 0);
  const [photo] = state.docs;
  const draft = { ...photo, _id: "drafts." + photoId };
  for (const patch of [{ aiEnabled: false }, { geo: point }, { location: "35, 135" }, { image: null }]) {
    for (const docs of [[{ ...photo, ...patch }], [photo, { ...draft, ...patch }]]) {
      state.docs = docs;
      assert.equal((await requestMapSuggestion(state.client, photoId)).status, "unavailable");
    }
  }
  for (const patch of [{ date: "2024-01-01" }, { capturedLocal: null }, { image: { asset: { _ref: "other" } } }]) {
    state.docs = [photo, { ...draft, ...patch }];
    assert.equal((await requestMapSuggestion(state.client, photoId, { refresh: true })).status, "unavailable");
  }
  state.docs = [draft];
  assert.equal((await requestMapSuggestion(state.client, photoId)).status, "unavailable");
  assert.equal(state.requests.length + state.writes.length, 0);
});

test("an enabled photo from this import queues once without sending the batch ID to the API", async t => {
  const state = setup(t);
  const importBatch = randomUUID();
  Object.assign(state.docs[0], { importBatch, isHidden: true });
  const original = structuredClone(state.docs);
  for (let i = 0; i < 2; i++) {
    assert.equal((await requestMapSuggestion(state.client, photoId, { importBatch })).status, "complete");
  }
  assert.deepEqual(state.docs, original);
  assert.equal(state.writes.length, 1);
  assert.deepEqual(state.requests.map(r => r.method), ["HEAD", "POST"]);
  assert.deepEqual(JSON.parse(state.requests[1].body), {
    action: "suggestMapLocation", id, runId: state.writes[0].runId,
  });
});

test("automatic imports require the published batch and explicit AI consent before reuse or dispatch", async t => {
  const state = setup(t);
  const importBatch = randomUUID();
  const [photo] = state.docs;
  const enabled = { ...photo, importBatch };
  const draft = { ...enabled, _id: "drafts." + photoId };
  for (const [docs, batch] of [
    [[enabled], ""],
    [[enabled], "another-batch"],
    [[photo, draft], importBatch],
    [[{ ...enabled, aiEnabled: undefined }, draft], importBatch],
    [[{ ...enabled, aiEnabled: false }], importBatch],
    [[enabled, { ...draft, aiEnabled: false }], importBatch],
  ]) {
    state.docs = docs;
    for (const job of [undefined, task("complete", { suggestion: point })]) {
      state.job = job;
      assert.equal((await requestMapSuggestion(state.client, photoId, { importBatch: batch })).status, "unavailable");
    }
  }
  assert.equal(state.requests.length + state.writes.length, 0);
});

test("a resumed import does not regenerate accepted or dismissed suggestions", async t => {
  const state = setup(t);
  const importBatch = randomUUID();
  state.docs[0].importBatch = importBatch;
  for (const status of ["accepted", "dismissed"]) {
    state.job = task(status);
    assert.equal((await requestMapSuggestion(state.client, photoId, { importBatch })).status, "unavailable");
  }
  assert.equal(state.requests.length + state.writes.length, 0);
});

test("active tasks reject duplicates, expired tasks get a new run with no stale result", async t => {
  const state = setup(t);
  for (const status of ["queued", "processing"]) {
    state.job = task(status, { suggestion: point, reason: "old" });
    const before = state.requests.length;
    const runId = state.job.runId;
    assert.match((await requestMapSuggestion(state.client, photoId, { refresh: true })).reason, /正在处理/);
    assert.equal(state.requests.length, before);
    state.job._updatedAt = new Date(Date.now() - 181_000).toISOString();
    assert.equal((await requestMapSuggestion(state.client, photoId)).status, "complete");
    const written = state.writes.at(-1);
    assert.notEqual(written.runId, runId);
    assert.ok(!("reason" in written) && !("suggestion" in written));
  }
});

test("dismissal clears the private suggestion, respects revisions and needs explicit refresh to regenerate", async t => {
  const state = setup(t, task("complete", { suggestion: point, reason: "old" }));
  const job = state.job;
  const patch = t.mock.method(state.client, "patch");
  await assert.rejects(dismissMapSuggestion(state.client, { ...job, _id: photoId }));
  for (const _rev of [undefined, null, ""]) {
    await assert.rejects(dismissMapSuggestion(state.client, { ...job, _rev }));
  }
  assert.equal(patch.mock.callCount(), 0);
  await assert.rejects(dismissMapSuggestion(state.client, { ...job, _rev: "old" }));
  assert.equal(state.writes.length, 0);
  await dismissMapSuggestion(state.client, job);
  assert.equal(state.job.status, "dismissed");
  assert.ok(!("suggestion" in state.job) && !("reason" in state.job));
  assert.equal((await readMapSuggestions(state.client)).size, 0);
  assert.equal((await requestMapSuggestion(state.client, photoId)).status, "unavailable");
  assert.equal(state.requests.length, 0);
  assert.equal((await requestMapSuggestion(state.client, photoId, { refresh: true })).status, "complete");
});

test("offline endpoints and permission failures never dispatch a POST", async t => {
  const state = setup(t);
  state.available = false;
  assert.equal((await requestMapSuggestion(state.client, photoId)).status, "error");
  state.available = true;
  state.denied = true;
  assert.equal((await requestMapSuggestion(state.client, photoId)).status, "error");
  assert.deepEqual(state.requests.map(r => r.method), ["HEAD", "HEAD"]);
  assert.equal(state.writes.length, 0);
});

test("trust the matching saved draft after lost HTTP responses, never a stale run or response body alone", async t => {
  const state = setup(t);
  for (const status of ["complete", "unavailable", "error"]) {
    state.respond = () => {
      state.job = { ...state.job, status, suggestion: status === "complete" ? point : null, reason: "已核对" };
      throw Error("connection lost");
    };
    assert.deepEqual(await requestMapSuggestion(state.client, photoId, { refresh: true }), { status, reason: "已核对" });
  }
  for (const patch of [{ runId: randomUUID() }, { assetId: "changed" }, { suggestion: null }, { status: "processing" }]) {
    state.respond = () => {
      state.job = { ...state.job, status: "complete", suggestion: point, ...patch };
      return Response.json({ status: "complete", suggestion: point });
    };
    assert.equal((await requestMapSuggestion(state.client, photoId, { refresh: true })).status, "error");
  }
});
