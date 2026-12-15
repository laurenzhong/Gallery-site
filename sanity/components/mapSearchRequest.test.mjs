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
  state.run = (text = input) => parseMapSearch(client, text, state.controller.signal);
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
