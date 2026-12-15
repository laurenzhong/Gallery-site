import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { evaluate, parse } from "groq-js";
import sharp from "sharp";
import handler from "../api/photo-ai.mjs";
import { suggestMapLocation } from "./map-location.mjs";

const digest = "a".repeat(40);
const assetId = "image-" + digest + "-1024x512-jpg";
const payload = {
  action: "suggestMapLocation", id: "drafts.ai-map-photo-1", runId: "989968cf-2455-4e04-a384-5c8e00c2b269",
};
const scene = { subjects: ["ocean"], conditions: ["day"], landmark: "" };
function fixture() {
  const target = {
    _id: "photo-1", _type: "photo", image: { asset: { _ref: assetId } }, importBatch: "PRIVATE-BATCH",
    title: "PRIVATE-TITLE", spot: "PRIVATE-SPOT", aiLocation: "none", aiEnabled: true, isHidden: true,
    date: "2026-02-08", capturedLocal: "2026-02-08T12:30:00", geo: { visibility: "private" },
  };
  const peer = {
    _id: "photo-peer", _type: "photo", image: { asset: { _ref: "PRIVATE-PEER-IMAGE" } },
    capturedLocal: "2026-02-08T12:26:00", subjects: ["ocean"], spot: "PRIVATE-OTHER",
    geo: { source: "exif", latitude: 24.998877, longitude: 114.665544, visibility: "exact" },
  };
  const image = {
    _id: assetId, _type: "sanity.imageAsset",
    url: "https://cdn.sanity.io/images/fixture/test/" + digest + "-1024x512.jpg",
  };
  const job = {
    _id: payload.id, _type: "photoLocationRequest", status: "queued", _rev: "pending",
    _updatedAt: new Date().toISOString(), runId: payload.runId, photoId: target._id,
    date: target.date, capturedLocal: target.capturedLocal, assetId,
  };
  return { target, peer, image, job };
}

async function read(data, query, params, perspective) {
  const dataset = Object.values(data).filter(doc => perspective === "raw" || !doc._id.startsWith("drafts."));
  return (await evaluate(parse(query), { dataset, params })).get();
}

// Run actual GROQ projections against local documents, with hooks for edits
// made after the job was queued, during thumbnail preparation or during inference.
async function run({ body = payload, setup, onPreview, onModel, claimed = true } = {}) {
  const data = fixture();
  setup?.(data);
  const calls = { claims: 0, previews: 0, requests: 0, commits: [] };
  const result = await suggestMapLocation(body, {
    project: "fixture", dataset: "test", subjects: ["ocean", "city"], conditions: ["day"],
    query: (query, params, perspective) => read(data, query, params, perspective),
    claim: async task => {
      calls.claims++;
      assert.equal(task._id, data.job._id);
      assert.equal(task._rev, data.job._rev);
      return claimed ? async (...args) => calls.commits.push(args) : null;
    },
    preview: async () => {
      calls.previews++;
      onPreview?.(data);
      return "data:image/jpeg;base64,fixture";
    },
    ask: async (image, prompt, schema, parseScene) => {
      calls.requests++;
      return parseScene(onModel?.(data) ?? scene);
    },
  });
  return { ...calls, result };
}

test("malformed, stale, already claimed and cross-photo jobs cannot spend model calls", async () => {
  const cases = [
    { body: { ...payload, id: "photo-1" } },
    { body: { ...payload, id: "drafts.ai-map-drafts.photo-1" } },
    { body: { ...payload, runId: "invalid" } },
    { body: { ...payload, prompt: "override" } },
    ...[{ photoId: "other" }, { runId: "other" }, { status: "processing" }, { status: "complete" },
      { _updatedAt: "2020-01-01T00:00:00Z" }].map(change => ({ setup: ({ job }) => Object.assign(job, change) })),
  ];
  for (const args of cases) {
    assert.deepEqual(await run(args), { result: null, claims: 0, previews: 0, requests: 0, commits: [] });
  }
  assert.deepEqual(await run({ claimed: false }), { result: null, claims: 1, previews: 0, requests: 0, commits: [] });
});

test("respect both draft and published GPS, AI consent, image and date before processing", async () => {
  for (const change of [
    { aiEnabled: false }, { date: "2025-02-01" }, { capturedLocal: "2026-02-08T01:00:00" },
    { image: { asset: { _ref: "other" } } }, { location: "-4.5, 18.2" },
    { geo: { latitude: 0, longitude: 0 } },
  ]) {
    for (const draft of [false, true]) {
      const reply = await run({ setup(data) {
        if (draft) data.draft = { ...data.target, _id: "drafts." + data.target._id, ...change };
        else Object.assign(data.target, change);
      } });
      assert.equal(reply.previews, 0);
      assert.equal(reply.requests, 0);
      assert.deepEqual(reply.result, { status: "unavailable" });
    }
  }
  const unexpected = await run({ setup({ image }) { image.url = "https://example.invalid/file.jpg"; } });
  assert.equal(unexpected.previews, 0);
  assert.equal(unexpected.requests, 0);
});

test("no valid date or reference skips thumbnail and model work, including private or estimated peers", async t => {
  t.mock.method(fs, "readFileSync", () => "{}");
  for (const setup of [
    ({ target, job }) => { target.date = job.date = null; target.capturedLocal = job.capturedLocal = null; },
    ({ peer }) => { peer.capturedLocal = "2024-06-05T08:00:00"; },
    ({ peer }) => { peer.image.asset._ref = assetId; },
    ({ peer }) => { peer.isHidden = true; },
    ({ peer }) => { peer.geo.visibility = "private"; },
    ({ peer }) => { peer.geo.visibility = "approximate"; },
    ({ peer }) => { peer.geo.source = "estimated"; },
    ({ target, peer }) => { peer.importBatch = target.importBatch; peer.isHidden = true; peer.geo.source = "manual"; },
  ]) {
    const reply = await run({ setup });
    assert.deepEqual(reply.result, { status: "unavailable" });
    assert.equal(reply.requests, 0);
    assert.equal(reply.previews, 0);
  }
});

test("a private batch can use its own EXIF fix, and a legacy coordinate string remains usable", async () => {
  for (const setup of [
    ({ target, peer }) => { peer.importBatch = target.importBatch; peer.isHidden = true; peer.geo.visibility = "private"; },
    ({ peer }) => { peer.location = "24.998877, 114.665544"; delete peer.geo; },
  ]) {
    const reply = await run({ setup });
    assert.deepEqual(reply.result, { status: "complete" });
    assert.equal(reply.requests, 1);
    assert.equal(reply.commits.length, 1);
    assert.equal(reply.commits[0][0].suggestion.referenceId, "photo-peer");
  }
});

test("check again before sending and after inference if a photo or its reference changes", async () => {
  const revoked = await run({ onPreview({ target }) { target.aiEnabled = false; } });
  assert.equal(revoked.previews, 1);
  assert.equal(revoked.requests, 0);
  assert.deepEqual(revoked.result, { status: "unavailable" });
  for (const onModel of [
    ({ target }) => { target.geo = { latitude: 1, longitude: 2 }; },
    ({ target }) => { target.aiEnabled = false; },
    ({ peer }) => { peer.geo.latitude = 50; },
    ({ peer }) => { peer.geo.visibility = "private"; },
    data => { delete data.peer; },
    () => ({ subjects: ["fake"], landmark: "http://invalid/", latitude: 2, longitude: 4 }),
  ]) {
    const reply = await run({ onModel });
    assert.equal(reply.requests, 1);
    assert.deepEqual(reply.result, { status: "unavailable" });
    assert.equal(reply.commits[0][0].suggestion, undefined);
    assert.ok(reply.commits[0][1].includes("suggestion"));
  }
});

test("model failure is retryable and stores no provider or image details", async () => {
  const reply = await run({ onModel() { throw Error("PRIVATE-RESPONSE"); } });
  assert.deepEqual(reply.result, { status: "error" });
  assert.equal(reply.commits.length, 1);
  assert.doesNotMatch(JSON.stringify(reply.commits), /PRIVATE-/);
  assert.ok(reply.commits[0][1].includes("suggestion"));
});

for (const detail of ["low", "high"]) test(`photo-ai (${detail}) sends a stripped target, writes only the private job and returns only status`, async t => {
  const data = fixture();
  const sample = await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#779099" } })
    .withExif({ IFD0: { Artist: "PRIVATE-EXIF" } }).jpeg().toBuffer();
  assert.ok((await sharp(sample).metadata()).exif);
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { SANITY_STUDIO_PROJECT_ID: "fixture", SANITY_STUDIO_DATASET: "test", SANITY_WRITE_TOKEN: "fake-write",
    OPENAI_API_ENDPOINT: "https://model.invalid/v1/responses", OPENAI_VISION_MODEL: "fixture-vision",
    OPENAI_STORY_MODEL: "fixture-story", OPENAI_VISION_IMAGE_DETAIL: detail, OPENAI_API_KEY: "fake-model" };
  const writes = [], sent = [], downloads = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.host === "cdn.sanity.io") {
      downloads.push([url.href, options.redirect, options.credentials]);
      return new Response(sample, { headers: { "Content-Type": "image/jpeg" } });
    }
    if (url.host === "model.invalid") {
      sent.push(JSON.parse(options.body));
      return Response.json({ output_text: JSON.stringify({ ...scene, latitude: 80, longitude: -10, landmark: "PRIVATE-ANSWER" }) });
    }
    assert.equal(url.host, "fixture.api.sanity.io");
    if (url.pathname.includes("/data/query/")) {
      const params = Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("$")).map(([k, v]) => [k.slice(1), JSON.parse(v)]));
      return Response.json({ result: await read(data, url.searchParams.get("query"), params, url.searchParams.get("perspective")) });
    }
    writes.push(...JSON.parse(options.body).mutations);
    return Response.json({ results: [{ document: { _rev: "claimed" } }] });
  });
  const res = {
    headers: {}, status(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    send(text) { this.body = JSON.parse(text); },
  };
  await handler({ method: "POST", body: payload }, res);
  assert.equal(res.code, 200);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
  assert.deepEqual(res.body, { status: "complete" });
  const params = detail === "high" ? "?w=1400&h=1400&fit=max&fm=jpg&q=90" : "?w=768&h=768&fit=max&fm=jpg";
  assert.deepEqual(downloads, [[data.image.url + params, "error", "omit"]]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "fixture-vision");
  assert.equal(sent[0].store, false);
  const content = sent[0].input[0].content;
  assert.equal(content[1].detail, detail);
  assert.deepEqual(content.map(item => item.type), ["input_text", "input_image"]);
  const image = content[1].image_url;
  assert.match(image, /^data:image\/jpeg;base64,/);
  const meta = await sharp(Buffer.from(image.split(",")[1], "base64")).metadata();
  assert.equal(meta.width, detail === "high" ? 1024 : 768);
  assert.equal(meta.height, meta.width / 2);
  assert.equal(meta.exif, undefined);
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE-|cdn\.sanity\.io|photo-peer|photo-1|24\.998877|114\.665544|2026-02-08|drafts\./);
  assert.deepEqual(writes.map(m => [m.patch.id, m.patch.ifRevisionID]), [[payload.id, "pending"], [payload.id, "claimed"]]);
  const stored = writes[1].patch.set.suggestion;
  assert.equal(stored.latitude, data.peer.geo.latitude);
  assert.equal(stored.longitude, data.peer.geo.longitude);
  assert.doesNotMatch(JSON.stringify(writes), /PRIVATE-|data:image/);
});
