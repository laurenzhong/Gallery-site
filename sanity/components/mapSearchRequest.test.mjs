import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Patch } from "@sanity/client";
import { evaluate, parse } from "groq-js";
import { parseMapSearch } from "./mapSearchRequest.ts";

const input = "上次在西贡海边有石阶的地方";
const intent = { place: "西贡", aliases: ["西貢", "Sai Kung"], keywords: ["石阶", "海边"], date: "", recent: true };
const time = { assetId: "image-" + "b".repeat(40) + "-24x36-jpg", capturedAt: "2024-02-29T00:00:00" };
const makeJob = (status, more) => ({
  _id: "drafts.ai-search-" + randomUUID(), _type: "photoMapSearchRequest", _rev: randomUUID(),
  _updatedAt: new Date().toISOString(), status, runId: randomUUID(), ...more,
});

function fixture(t, jobs = []) {
  const state = { jobs, calls: [], reads: [], writes: [], controller: new AbortController(), online: true };
  const client = {
    async fetch(query, params, options) {
      state.reads.push(options);
      return (await evaluate(parse(query), { dataset: structuredClone(jobs), params })).get();
    },
    async create(values) {
      state.writes.push(structuredClone(values));
      jobs.push(makeJob("queued", values));
    },
    patch(id) { return new Patch(id, {}, client); },
    async mutate({ patch }) {
      const doc = jobs.find(row => row._id === patch.id);
      assert.equal(patch.ifRevisionID, doc._rev);
      if (state.deny) throw Object.assign(Error("private error"), { statusCode: 409 });
      state.writes.push(patch);
      Object.assign(doc, patch.set, { _rev: randomUUID(), _updatedAt: new Date().toISOString() });
      for (const key of patch.unset || []) delete doc[key];
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    state.calls.push({ url, ...options });
    if (options.method === "HEAD") return new Response(null, { status: state.online ? 204 : 503 });
    const { id, runId } = JSON.parse(options.body);
    const job = jobs.find(row => row._id === id && row.runId === runId);
    if (state.onPost) return state.onPost(job);
    Object.assign(job, { status: "complete", intent, _rev: randomUUID() });
    return Response.json({ status: "complete" });
  });
  state.run = (text = input, photos) => parseMapSearch(client, text, state.controller.signal, photos);
  return state;
}

test("only IDs cross the same-site boundary and a new random run reuses the cleared private slot", async t => {
  const state = fixture(t);
  assert.deepEqual(await state.run(), intent);
  assert.deepEqual(await state.run(), intent);
  assert.equal(state.jobs.length, 1);
  assert.deepEqual(state.calls.map(call => call.method), ["HEAD", "POST", "HEAD", "POST"]);
  assert.ok(state.calls.every(call => call.url === "/api/photo-ai" && call.cache === "no-store" &&
    call.redirect === "error" && call.signal instanceof AbortSignal));
  const [first, next] = state.calls.filter(call => call.method === "POST").map(call => JSON.parse(call.body));
  assert.deepEqual(first, { action: "parseMapSearch", id: state.jobs[0]._id, runId: state.writes[0].runId });
  assert.deepEqual(next, { ...first, runId: state.writes[2].set.runId });
  assert.notEqual(first.runId, next.runId);
  assert.equal(state.writes[0].input, input);
  assert.equal(state.writes[2].set.input, input);
  assert.ok(state.reads.every(row => row.useCdn === false && row.perspective === "raw" && row.signal instanceof AbortSignal));
  assert.deepEqual(Object.keys(state.jobs[0]).sort(), ["_id", "_rev", "_type", "_updatedAt", "status"]);
  assert.equal(state.jobs[0].status, "idle");
});

test("a stale slot can be recovered without touching another active request, unrelated draft or public document", async t => {
  const protectedJobs = [makeJob("processing"), makeJob("queued"), makeJob("complete"),
    makeJob("idle", { _id: "not-a-draft" }), makeJob("idle", { _type: "photo" }), makeJob("idle", { _id: "drafts.other" })];
  const expired = makeJob("queued", { _updatedAt: "2025-01-01T00:00:00Z", input: "old" });
  const before = structuredClone(protectedJobs);
  const state = fixture(t, [...protectedJobs, expired]);
  await state.run();
  assert.deepEqual(state.jobs.slice(0, -1), before);
  assert.equal(state.jobs.length, before.length + 1);
  assert.equal(expired.status, "idle");
  assert.equal(expired.input, undefined);
});

test("read only validated private results after a lost response and drop malformed capture times individually", async t => {
  const state = fixture(t);
  state.onPost = job => {
    Object.assign(job, {
      status: "complete", intent: { ...intent, place: "巴黎", latitude: 22, longitude: 114 },
      captureTimes: [null, {}, { ...time, assetId: "bad" }, { ...time, capturedAt: time.capturedAt + "Z" }, { ...time, extra: 1 }],
    });
    throw Error("network");
  };
  assert.deepEqual(await state.run(), { ...intent, place: "", aliases: [], captureTimes: [time] });
  assert.equal(state.jobs[0].captureTimes, undefined);
});

test("a stale result cannot be used, nor can cleanup replace a newer run", async t => {
  const state = fixture(t);
  const other = randomUUID();
  state.onPost = job => {
    Object.assign(job, { runId: other, status: "complete", intent });
    return Response.json({ status: "complete", intent });
  };
  await assert.rejects(state.run(), /无法解析/);
  assert.equal(state.jobs[0].runId, other);
  assert.equal(state.jobs[0].status, "complete");
  assert.equal(state.writes.length, 1);
});

test("unavailable API, invalid input and conflicting write cannot dispatch a model request", async t => {
  const state = fixture(t, [makeJob("idle")]);
  for (const text of ["", "  ", "a".repeat(161), "a\nb", null]) await assert.rejects(state.run(text), /单行/);
  assert.equal(state.calls.length, 0);
  state.online = false;
  await assert.rejects(state.run(), /无法解析/);
  assert.equal(state.reads.length, 0);
  state.online = true;
  state.deny = true;
  await assert.rejects(state.run(), /无法解析/);
  assert.deepEqual(state.calls.map(call => call.method), ["HEAD", "HEAD"]);
  assert.deepEqual(state.writes, []);
});

test("double-click is ignored and an aborted search clears its own queued text using a fresh signal", async t => {
  const state = fixture(t);
  state.onPost = () => { state.controller.abort(); throw Error("offline"); };
  const result = state.run();
  await assert.rejects(state.run(), /正在解析/);
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(state.jobs[0].status, "idle");
  assert.equal(state.jobs[0].input, undefined);
  assert.equal(state.reads.at(-1).signal.aborted, false);
  await assert.rejects(state.run(), { name: "AbortError" });
  assert.deepEqual(state.calls.map(call => call.method), ["HEAD", "POST"]);
});

const photos = Array.from({ length: 6 }, (_, i) => ({
  _id: "photo-" + i, assetId: "image-" + String(i).padStart(40, "b") + "-24x36-jpg",
  title: "PRIVATE", geo: { latitude: 22, longitude: 114 }, capturedLocal: "PRIVATE-TIME",
}));
const shot = index => ({
  index, clue: "沿海小径通向开阔的岩壁。", match: "likely", viewpoints: ["東壩觀景點"], keywords: ["岩壁"],
});

test("selected photos queue only ordered IDs, return independently validated shots and leave no selection behind", async t => {
  const state = fixture(t);
  state.onPost = job => {
    Object.assign(job, {
      status: "complete", intent, captureTimes: [time],
      shots: photos.map((_, i) => ({ ...shot(i), viewpoints: ["西贡", "Sai Kung", "東壩觀景點"], latitude: 24 })).reverse(),
    });
    return Response.json({ status: "complete" });
  };
  const result = await state.run(input, photos);
  assert.deepEqual(result, { ...intent, shots: photos.map((_, i) => shot(i)), captureTimes: [time] });
  const queued = state.writes[0];
  assert.deepEqual(queued.photos, photos.map(({ _id, assetId }) => ({ photoId: _id, assetId })));
  assert.equal(queued.photosRunId, queued.runId);
  assert.doesNotMatch(JSON.stringify(queued), /PRIVATE|latitude|longitude/);
  assert.deepEqual(JSON.parse(state.calls[1].body), { action: "parseMapSearch", id: queued._id, runId: queued.runId });
  assert.deepEqual(Object.keys(state.jobs[0]).sort(), ["_id", "_rev", "_type", "_updatedAt", "status"]);
  const next = await state.run(input, []);
  assert.equal(next.shots, undefined);
  assert.ok(state.writes[2].unset.includes("photos"));
  assert.ok(state.writes[2].unset.includes("photosRunId"));
});

test("reject oversized, repeated or invalid selections before creating a task", async t => {
  const state = fixture(t);
  for (const selection of [
    [...photos, photos[0]], [photos[0], photos[0]], [photos[0], { ...photos[0], _id: "copy" }],
    [{ ...photos[0], _id: "drafts.photo" }], [{ ...photos[0], assetId: "bad-image" }], [null],
  ]) await assert.rejects(state.run(input, selection), /最多分析/);
  assert.deepEqual(state.calls, []);
  assert.deepEqual(state.writes, []);
});

test("never associate a missing, duplicated or wrong photo index with a selected image", async t => {
  const state = fixture(t);
  for (const shots of [undefined, [shot(0)], [shot(0), shot(0)], [shot(0), shot(2)]]) {
    state.onPost = job => {
      Object.assign(job, { status: "complete", intent, shots });
      return Response.json({ status: "complete", shots: [shot(0), shot(1)] });
    };
    await assert.rejects(state.run(input, photos.slice(0, 2)), /无法分析/);
    assert.equal(state.jobs[0].photos, undefined);
    assert.equal(state.jobs[0].shots, undefined);
  }
});
