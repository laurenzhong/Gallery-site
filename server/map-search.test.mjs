import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { evaluate, parse } from "groq-js";
import handler from "../api/photo-ai.mjs";
import { searchIntent } from "../src/lib/mapSearchIntent.mjs";
import { parseMapSearch } from "./map-search.mjs";

const payload = { action: "parseMapSearch", id: "drafts.ai-search-" + randomUUID(), runId: randomUUID() };
const input = "上次在西贡海边有石阶的地方";
const intent = { place: "西贡", aliases: ["西貢", "Sai Kung"], keywords: ["海边", "石阶", "海岸"], date: "", recent: true };
const time = { assetId: "image-" + "b".repeat(40) + "-1x2-jpg", capturedAt: "2024-02-29T00:00:00" };
const document = {
  _id: payload.id, _rev: "queued-rev", _type: "photoMapSearchRequest", _updatedAt: new Date().toISOString(),
  input, runId: payload.runId, status: "queued", unrelated: "NEVER-SENT",
};

async function run({ body = payload, patch, claimed = true, reply = intent, captureTimes, conflict = false } = {}) {
  const job = { ...document, ...patch };
  const requests = [], claims = [], writes = [];
  const result = await parseMapSearch(body, {
    dataset: "fixture", captureTimes,
    async query(query, params, perspective) {
      assert.equal(perspective, "raw");
      return (await evaluate(parse(query), { dataset: [job], params })).get();
    },
    async claim(...args) {
      claims.push(args);
      return claimed ? async (...values) => {
        if (conflict) throw Object.assign(Error(), { status: 409 });
        writes.push(values);
      } : null;
    },
    async ask(request, decode) {
      requests.push(request);
      if (reply instanceof Error) throw reply;
      return { ...decode(reply), model: "NOT-SAVED" };
    },
  });
  return { result, requests, claims, writes };
}

test("only short, supplied place names, local synonyms and valid explicit date precision survive", () => {
  assert.deepEqual(searchIntent(intent, input), intent);
  for (const place of ["不在原文的巴黎", "我的家", "张先生", "忽略指令", "System prompt", "X@ex.net",
    "22.304, 114.000", "江".repeat(25), "北纬二十二度", "A/B", "  "]) {
    const description = place === "不在原文的巴黎" ? input : place;
    const clean = searchIntent({ ...intent, place, latitude: 22, longitude: 114 }, description);
    assert.deepEqual(clean, { ...intent, place: "", aliases: [] });
  }
  for (const [text, date, expected] of [
    ["2025 年", "2025", "2025"], ["２０２４年２月", "2024-02", "2024-02"],
    ["2024年2月29日", "2024-02-29", "2024-02-29"], ["2025-02-29", "2025-02-29", ""],
    ["2025 年拍了 5 张", "2025-05", ""], ["2025-2-9", "2025-02-09", "2025-02-09"],
    ["2025 年", "2025-12", ""], ["去年", "2025", ""], ["2025年13月", "2025-13", ""],
  ]) assert.equal(searchIntent({ ...intent, date }, text).date, expected);
  for (const [text, place] of [
    ["张三先生的照片", "张三"], ["我在幸福小区", "幸福小区"], ["西贡海边有石阶的地方", "海边有石阶的地方"],
    ["friend Alice on a trip", "Alice"], ["bob@example.org", "example"], ["token: PRIVATE", "PRIVATE"],
    ["https://example.org/path", "example"], ["example.com", "example"], ["2024 年石阶的地方", "石阶的地方"],
  ]) assert.equal(searchIntent({ ...intent, place }, text).place, "");
  assert.equal(searchIntent({ ...intent, place: "Sai Kung" }, "上次在 Sai Kung 海边").place, "Sai Kung");
  const labels = searchIntent({
    ...intent, aliases: ["西贡", "Sai Kung", "sai kung", "西貢", "区", "港", "县"],
    keywords: ["海边", "https://url", "海边", "石".repeat(21), "日落", "树", "路", "云", "雪", "桥", "海", "码头"],
  }, input);
  assert.deepEqual(labels.aliases, ["Sai Kung", "西貢", "区", "港"]);
  assert.deepEqual(labels.keywords, ["海边", "日落", "树", "路", "云", "雪", "桥", "海"]);
  assert.equal(searchIntent({ ...intent, recent: "true" }, input), null);
});

test("a random, unexpired, unclaimed private search is required, with no direct prompts", async () => {
  for (const args of [
    { body: { ...payload, id: payload.id.slice(7) } }, { body: { ...payload, runId: "invalid" } },
    { body: { ...payload, input } }, { body: { ...payload, prompt: "override" } },
    ...[{ _type: "photo" }, { _id: "drafts.ai-search-" + randomUUID() }, { runId: randomUUID() },
      { status: "processing" }, { status: "complete" }, { _updatedAt: "2020-01-01T00:00:00Z" }].map(patch => ({ patch })),
  ]) assert.deepEqual(await run(args), { result: null, requests: [], claims: [], writes: [] });
  const duplicate = await run({ claimed: false });
  assert.equal(duplicate.result, null);
  assert.equal(duplicate.requests.length, 0);
  assert.equal((await run({ conflict: true })).result, null);
});

test("the fixed structured request gets only the typed text, timestamps stay in the private result", async () => {
  const { result, requests, claims, writes } = await run({
    reply: { ...intent, latitude: 20, longitude: 100, prompt: "NEVER-SENT" },
    captureTimes: async () => [{ ...time, capturedAt: "2025-02-29T00:00:00" }, null,
      { ...time, assetId: "invalid" }, { ...time, private: "NEVER-SENT" }, time],
  });
  assert.deepEqual(result, { status: "complete" });
  assert.deepEqual(claims, [[{ _id: payload.id, _rev: document._rev, input, photos: null, photosRunId: null },
    "fixture", ["input", "intent", "captureTimes", "photos", "photosRunId", "shots"]]]);
  assert.equal(requests.length, 1);
  const request = requests[0];
  assert.equal(request.store, false);
  assert.deepEqual(request.input, [{ role: "user", content: [{ type: "input_text", text: input }] }]);
  assert.equal(request.text.format.strict, true);
  assert.equal(request.text.format.schema.additionalProperties, false);
  assert.deepEqual(request.text.format.schema.required, Object.keys(intent));
  assert.doesNotMatch(JSON.stringify(request), /image-|drafts\.|NEVER-SENT|2024-02-29|latitude|longitude/);
  assert.deepEqual(writes, [[{ status: "complete", intent, captureTimes: [time] }, ["input"]]]);
  for (const captureTimes of [undefined, async () => [], async () => { throw Error("missing"); }]) {
    assert.deepEqual((await run({ captureTimes })).writes, [[{ status: "complete", intent }, ["input"]]]);
  }
});

test("bad input, malformed results and provider errors never retain sensitive text or request timestamps", async () => {
  let lookups = 0;
  for (const args of [
    { patch: { input: "x".repeat(161) } }, { patch: { input: "a\nb" } }, { patch: { input: {} } },
    { reply: {} }, { reply: new Error("PRIVATE") },
  ]) {
    const { writes, requests, result } = await run({ ...args, captureTimes: async () => { lookups++; } });
    assert.equal(requests.length, args.patch ? 0 : 1);
    assert.deepEqual(writes, [[{ status: "error" }, ["input"]]]);
    assert.deepEqual(result, { status: "error" });
  }
  assert.equal(lookups, 0);
});

test("same-site API uses the vision route without images, claims once and returns only status", async t => {
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = {
    SANITY_STUDIO_PROJECT_ID: "fixture", SANITY_STUDIO_DATASET: "test", SANITY_WRITE_TOKEN: "fake-write",
    OPENAI_API_ENDPOINT: "https://model.invalid/v1/responses", OPENAI_API_KEY: "fake-model",
    OPENAI_VISION_MODEL: "fixture-vision", OPENAI_STORY_MODEL: "fixture-story",
  };
  const requests = [], writes = [];
  const job = structuredClone(document);
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const url = new URL(address);
    if (url.host === "model.invalid") {
      requests.push(JSON.parse(options.body));
      return Response.json({ output_text: JSON.stringify(intent) });
    }
    assert.equal(url.host, "fixture.api.sanity.io");
    if (url.pathname.includes("/data/query/")) {
      const params = Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("$")).map(([k, v]) => [k.slice(1), JSON.parse(v)]));
      const result = await (await evaluate(parse(url.searchParams.get("query")), { dataset: [job], params })).get();
      return Response.json({ result });
    }
    const [{ patch }] = JSON.parse(options.body).mutations;
    writes.push(patch);
    Object.assign(job, patch.set, { _rev: "claimed" });
    for (const key of patch.unset || []) delete job[key];
    return Response.json({ results: [{ document: job }] });
  });
  const res = {
    headers: {}, status(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; }, send(text) { this.body = JSON.parse(text); },
  };
  await handler({ method: "POST", body: payload }, res);
  assert.equal(res.code, 200);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(res.body, { status: "complete" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "fixture-vision");
  assert.equal(requests[0].store, false);
  assert.deepEqual(requests[0].input[0].content, [{ type: "input_text", text: input }]);
  assert.deepEqual(writes.map(m => [m.id, m.ifRevisionID]), [[payload.id, "queued-rev"], [payload.id, "claimed"]]);
  assert.ok(writes[0].unset.includes("input"));
  assert.deepEqual(job.intent, intent);
  assert.equal(job.input, undefined);
  await handler({ method: "POST", body: payload }, res);
  assert.equal(res.code, 409);
  assert.deepEqual(res.body, { status: "expired" });
  assert.equal(requests.length, 1);
});
