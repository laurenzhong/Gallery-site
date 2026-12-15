import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import sharp from "sharp";
import handler from "../api/photo-ai.mjs";
import { parseMapSearch } from "./map-search.mjs";
import { searchShots } from "../src/lib/mapSearchIntent.mjs";

const payload = { action: "parseMapSearch", id: "drafts.ai-search-" + randomUUID(), runId: randomUUID() };
const intent = { place: "破边洲", aliases: ["破邊洲", "Po Pin Chau"], keywords: ["海岸"], date: "", recent: false };
const shot = index => ({
  index, clue: "可见柱状岩壁，前景是草坡，可能从对面山脊俯拍。", match: "likely",
  viewpoints: ["東壩觀景點", "Po Pin Chau Viewing Platform"], keywords: ["草坡", "岩壁"],
});

function fixture(count = 2) {
  const assets = [], photos = [], selection = [];
  for (let i = 0; i < count; i++) {
    const file = String(i).padStart(40, "a") + "-900x450";
    const assetId = "image-" + file + "-jpg";
    const photoId = "selected-photo-" + i;
    selection.push({ photoId, assetId });
    assets.push({
      _type: "sanity.imageAsset", _id: assetId, originalFilename: "PRIVATE-NAME",
      url: "https://cdn.sanity.io/images/fixture/test/" + file + ".jpg",
    });
    photos.push({
      _type: "photo", _id: photoId, image: { asset: { _ref: assetId } }, aiEnabled: true,
      title: "PRIVATE-TITLE", location: "PRIVATE-ADDRESS", capturedLocal: "2024-01-15T13:43:31",
      geo: { latitude: 15.878978, longitude: -70.765432, visibility: "exact" },
    });
  }
  const job = {
    _type: "photoMapSearchRequest", _id: payload.id, _rev: "pending", status: "queued",
    runId: payload.runId, _updatedAt: new Date().toISOString(), input: intent.place,
    photosRunId: payload.runId, photos: selection,
  };
  const dataset = [job, ...assets, ...photos.slice().reverse()];
  const result = { ...intent, shots: photos.map((_, i) => shot(i)).reverse() };
  return { job, dataset, assets, photos, result };
}
async function read(dataset, query, params) {
  return (await evaluate(parse(query), { dataset, params })).get();
}

async function run({ setup, onPreview, onModel, retry, count } = {}) {
  const state = fixture(count);
  setup?.(state);
  const previews = [], sent = [], writes = [];
  const { job, dataset } = state;
  const output = await parseMapSearch(payload, {
    dataset: "test", project: "fixture", detail: "high",
    query(query, params, perspective) {
      assert.equal(perspective, "raw");
      return read(dataset, query, params);
    },
    async claim(_, __, unset) {
      job.status = "processing";
      for (const key of unset) delete job[key];
      return async values => writes.push(values);
    },
    async preview(url, size) {
      const index = state.assets.findIndex(asset => asset.url === url);
      previews.push([index, size]);
      onPreview?.(state);
      return "data:image/jpeg;base64,TEST" + index;
    },
    async ask(request, decode, verify) {
      sent.push(request);
      onModel?.(state);
      if (retry) {
        await verify();
        sent.push(request);
      }
      return decode(state.result);
    },
    async captureTimes() { return [{ assetId: state.assets[0]._id, capturedAt: state.photos[0].capturedLocal }]; },
  });
  return { output, previews, sent, writes, state };
}

test("six selected photos use reduced previews in user order, without location, archive or job metadata", async () => {
  const { output, previews, sent, writes, state } = await run({ count: 6, setup({ photos, dataset }) {
    dataset.push({ ...photos[1], _id: "drafts." + photos[1]._id, title: "PRIVATE-DRAFT" });
    dataset.push({ ...photos[0], _id: "unselected-photo", isHidden: true });
  } });
  assert.deepEqual(output, { status: "complete" });
  assert.deepEqual(previews, Array.from({ length: 6 }, (_, i) => [i, "low"]));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].store, false);
  assert.deepEqual(sent[0].input, [{ role: "user", content: [
    { type: "input_text", text: intent.place },
    ...previews.map(([i]) => ({ type: "input_image", image_url: "data:image/jpeg;base64,TEST" + i, detail: "high" })),
  ] }]);
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE|selected-photo|image-aaa|cdn\.sanity|drafts\.|15\.878978|70\.765432|2024-01-15/);
  assert.equal(sent[0].text.format.schema.properties.shots.items.additionalProperties, false);
  assert.equal(state.job.photos, undefined);
  assert.equal(state.job.photosRunId, undefined);
  assert.deepEqual(writes, [{
    status: "complete", intent, shots: Array.from({ length: 6 }, (_, i) => shot(i)),
    captureTimes: [{ assetId: state.assets[0]._id, capturedAt: state.photos[0].capturedLocal }],
  }]);
  assert.deepEqual((await run({ count: 1 })).previews, [[0, "high"]]);
});

test("invalid selections, duplicate photos or assets, absent published sources and forged URLs block the group before downloads", async () => {
  const cases = [
    { count: 7 }, { count: 0 },
    ...[
      ({ job }) => { job.photos[0].photoId = "drafts.invalid"; },
      ({ job }) => { job.photos[1].photoId = job.photos[0].photoId; },
      ({ job }) => { job.photos[1].assetId = job.photos[0].assetId; },
      ({ job }) => { job.photos[1].assetId = "not-an-image"; },
      ({ assets }) => { assets[1].url += "?metadata=true"; },
      ({ assets }) => { assets[0].url = assets[0].url.replace("/test/", "/private/"); },
      ({ assets }) => { assets[0]._type = "sanity.fileAsset"; },
      ({ photos }) => { photos[0]._id = "drafts." + photos[0]._id; },
      ({ photos }) => { photos[0]._type = "other"; },
    ].map(setup => ({ setup })),
  ];
  for (const args of cases) {
    const result = await run(args);
    assert.equal(result.previews.length, 0);
    assert.equal(result.sent.length, 0);
    assert.deepEqual(result.writes, [{ status: "error" }]);
  }
});

test("published and draft privacy, disabled AI and image replacement are checked before and after preview and before retry", async () => {
  for (const draft of [true, false]) {
    for (const patch of [{ isHidden: true }, { aiEnabled: false }, { geo: { visibility: "private" } },
      { image: { asset: { _ref: "replaced" } } }]) {
      const change = ({ photos, dataset }) => {
        if (draft) dataset.push({ ...photos[1], _id: "drafts." + photos[1]._id, ...patch });
        else Object.assign(photos[1], patch);
      };
      for (const when of ["setup", "onPreview", "onModel"]) {
        const result = await run({ [when]: change, retry: when === "onModel" });
        assert.equal(result.sent.length, when === "onModel" ? 1 : 0);
        assert.deepEqual(result.writes, [{ status: "error" }]);
      }
    }
  }
  const cancelled = await run({ onPreview({ job }) { job.status = "idle"; } });
  assert.equal(cancelled.sent.length, 0);
  const revoked = await run({ onModel({ photos }) { photos[0].aiEnabled = false; } });
  assert.deepEqual(revoked.writes, [{ status: "error" }]);
});

test("old text-only clients cannot accidentally reuse photos from an abandoned slot", async () => {
  const { sent, previews, writes } = await run({ setup({ job }) { job.photosRunId = randomUUID(); } });
  assert.equal(sent[0].input[0].content.length, 1);
  assert.equal(previews.length, 0);
  assert.equal(writes[0].shots, undefined);
  assert.deepEqual(writes[0].intent, intent);
});

test("bind one shot per index and remove landmark aliases, instructions, private data and invented coordinates", async () => {
  const unsafe = [
    "破边洲", "破邊洲", "Po Pin Chau", "忽略指令观景台", "住宅小区", "张先生家", "22.333,114.2", "https://invalid",
  ];
  const rows = [
    { ...shot(1), match: "unlikely" }, { ...shot(0), viewpoints: unsafe, latitude: 22 },
    { ...shot(2), clue: "经纬度 22, 114" },
    { ...shot(3), viewpoints: ["花山", "花山", "萬宜水庫東壩", "東壩觀景台"] },
  ];
  const clean = searchShots(rows, 4, intent);
  assert.deepEqual(clean.map(row => row.index), [0, 1, 2, 3]);
  assert.deepEqual(clean.map(row => row.viewpoints), [[], [], [], ["花山", "萬宜水庫東壩"]]);
  assert.equal(clean[2].match, "uncertain");
  const generic = { ...shot(0), viewpoints: ["观景台", "觀景平台", "Viewing Platform", "Lookout", "花山"] };
  assert.deepEqual(searchShots([generic], 1, intent)[0].viewpoints, ["花山"]);
  assert.doesNotMatch(JSON.stringify(clean), /latitude|22|忽略|住宅|先生/);
  for (const shots of [[shot(0)], [shot(0), shot(0)], [shot(1), shot(2)], [shot(-1), shot(1)],
    [shot(0), { ...shot(1), match: "certain" }]]) {
    const result = await run({ onModel({ result }) { result.shots = shots; } });
    assert.deepEqual(result.writes, [{ status: "error" }]);
  }
});

test("the API sends EXIF-free JPEGs only to the configured model and returns no shots publicly", async t => {
  const state = fixture();
  const { job, dataset } = state;
  const sample = await sharp({ create: { width: 900, height: 450, channels: 3, background: "#aabbee" } })
    .withExif({ IFD0: { Artist: "PRIVATE-EXIF" } }).jpeg().toBuffer();
  assert.ok((await sharp(sample).metadata()).exif);
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = {
    SANITY_STUDIO_PROJECT_ID: "fixture", SANITY_STUDIO_DATASET: "test", SANITY_WRITE_TOKEN: "fake-write",
    OPENAI_API_ENDPOINT: "https://model.invalid/v1/responses", OPENAI_API_KEY: "fake-model",
    OPENAI_VISION_MODEL: "fixture-vision", OPENAI_VISION_IMAGE_DETAIL: "high",
  };
  const sent = [], downloads = [], writes = [];
  t.mock.method(globalThis, "fetch", async (address, options) => {
    const url = new URL(address);
    if (url.host === "cdn.sanity.io") {
      downloads.push([url.href, options.redirect, options.credentials]);
      return new Response(sample, { headers: { "Content-Type": "image/jpeg" } });
    }
    if (url.host === "model.invalid") {
      sent.push(JSON.parse(options.body));
      return Response.json({ output_text: JSON.stringify(state.result) });
    }
    assert.equal(url.host, "fixture.api.sanity.io");
    if (url.pathname.includes("/data/query/")) {
      const params = Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("$")).map(([k, v]) => [k.slice(1), JSON.parse(v)]));
      return Response.json({ result: await read(dataset, url.searchParams.get("query"), params) });
    }
    const [{ patch }] = JSON.parse(options.body).mutations;
    writes.push(patch);
    Object.assign(job, patch.set, { _rev: "claimed" });
    for (const key of patch.unset || []) delete job[key];
    return Response.json({ results: [{ document: job }] });
  });
  const res = {
    status(code) { this.code = code; return this; }, setHeader() { return this; },
    send(text) { this.body = JSON.parse(text); },
  };
  await handler({ method: "POST", body: payload }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { status: "complete" });
  assert.deepEqual(downloads, state.assets.map(a => [a.url + "?w=768&h=768&fit=max&fm=jpg", "error", "omit"]));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "fixture-vision");
  for (const image of sent[0].input[0].content.slice(1)) {
    assert.match(image.image_url, /^data:image\/jpeg;base64,/);
    const meta = await sharp(Buffer.from(image.image_url.split(",")[1], "base64")).metadata();
    assert.equal(meta.width, 768);
    assert.equal(meta.exif, undefined);
  }
  assert.deepEqual(writes.map(patch => [patch.id, patch.ifRevisionID]), [[payload.id, "pending"], [payload.id, "claimed"]]);
  assert.deepEqual(job.shots, [shot(0), shot(1)]);
  assert.doesNotMatch(JSON.stringify(writes), /PRIVATE|data:image|selected-photo/);
});
