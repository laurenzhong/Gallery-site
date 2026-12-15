import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import handler from "../api/photo-ai.mjs";
import { modelImageUrl, photoModelRoute } from "./photo-ai-policy.mjs";

const draftRequestId = "drafts.ai-story-request-test-photo";
const runId = "613c7500-3534-4c86-8a0a-650f12e8ba71";
const fingerprint = "a".repeat(40);
const asset = {
  _id: `image-${fingerprint}-4000x3000-jpg`, _type: "sanity.imageAsset",
  url: `https://cdn.sanity.io/images/fixture-gallery/fixture/${fingerprint}-4000x3000.jpg`,
};
const image = { asset: { _type: "reference", _ref: asset._id } };
const photo = { _id: "test-photo", _type: "photo", image };
const focusJob = {
  _id: "drafts.ai-focus-request-test-photo", _rev: "queued-revision", _type: "photoFocusRequest",
  status: "queued", runId, photoId: photo._id, assetId: asset._id, _updatedAt: new Date().toISOString(),
};
const focusBody = { action: "suggestPhotoFocus", id: focusJob._id, runId };
const focusDocuments = [focusJob, photo, asset];
const point = { x: 0.3, y: 0.72 };
const reply = output => ({ status: 200, payload: { output_text: JSON.stringify(output) } });
const classification = { title: "Fixture", altText: "Photo", focalPoint: point };
const importStory = { title: "A walk", excerpt: "A day at sea.", body: ["Along the shore."] };
const storyOverrides = {
  OPENAI_STORY_MODEL: "gpt-6.2-sol",
  OPENAI_STORY_FALLBACK_MODEL: "alternate-story-model",
  OPENAI_STORY_IMAGE_DETAIL: "auto",
};

test("other gateways keep their vision settings even if the model name matches Speedance", () => {
  const config = {
    OPENAI_BASE_URL: "https://models.example.org/",
    OPENAI_VISION_MODEL: "gpt-6.1-sol", OPENAI_VISION_FALLBACK_MODEL: "local-backup",
  };
  assert.deepEqual(photoModelRoute("story", config), {
    endpoint: "https://models.example.org/v1/responses", model: "gpt-6.1-sol", retryModel: "local-backup", detail: "low",
  });
  assert.equal(photoModelRoute("vision", config).detail, "low");
});

test("setting the story model back to the vision model restores its fallback and image detail", () => {
  const endpoint = "https://speedance.pro/v1/responses";
  const config = {
    OPENAI_API_ENDPOINT: endpoint, OPENAI_VISION_MODEL: "gpt-6.1-sol", OPENAI_STORY_MODEL: " gpt-6.1-sol ",
  };
  assert.deepEqual(photoModelRoute("story", config), {
    endpoint, model: "gpt-6.1-sol", retryModel: "gpt-5.6-sol", detail: "high",
  });
});

test("Speedance vision and story detail can be overridden independently and ignore invalid levels", () => {
  const settings = (vision, story) => {
    const config = {
      OPENAI_API_ENDPOINT: "https://speedance.pro/v1/responses", OPENAI_VISION_MODEL: "gpt-6.1-sol",
      OPENAI_VISION_IMAGE_DETAIL: vision, OPENAI_STORY_IMAGE_DETAIL: story,
    };
    return ["vision", "story"].map(purpose => photoModelRoute(purpose, config).detail);
  };
  assert.deepEqual(settings(), ["high", "high"]);
  assert.deepEqual(settings(" low ", "auto"), ["low", "auto"]);
  assert.deepEqual(settings("auto", " low "), ["auto", "low"]);
  assert.deepEqual(settings("unrecognized", "ultra"), ["high", "high"]);
});

test("high detail requests a quality 90 thumbnail without sending the original file", () => {
  const source = asset.url + "?w=150&h=100&fit=crop";
  assert.equal(modelImageUrl(source, "high"), asset.url + "?w=1400&h=1400&fit=max&fm=jpg&q=90");
  assert.equal(modelImageUrl(source, "auto"), asset.url + "?w=1400&h=1400&fit=max&fm=jpg");
});

test("Studio can check availability without queuing a job or calling the provider", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("availability must not call any service"));
  const original = process.env;
  t.after(() => { process.env = original; });
  process.env = { SANITY_WRITE_TOKEN: "fixture", VITE_SANITY_PROJECT_ID: "fixture" };
  const res = {
    setHeader(key, value) { assert.equal(key, "Cache-Control"); assert.equal(value, "no-store"); },
    status(code) { this.code = code; return this; },
    end() { return this.code; },
  };
  assert.equal(await handler({ method: "HEAD" }, res), 503);
  process.env.OPENAI_API_KEY = "fixture";
  assert.equal(await handler({ method: "HEAD" }, res), 204);
});

async function runWorker(t, {
  modelReplies = [], claimStatus = 200, finishStatus = 200, generateStory = false, storyDraft = false, storyRunId = runId,
  modelConfig = {},
  focusData, focusRequest = focusBody, hotspot, approvedImage = image, hotspotStatus = 200,
  before = {}, concurrent, policy, classificationData, proposalData, photoId = "test-photo",
} = {}) {
  const config = {
    AI_WEBHOOK_SECRET: "fixture-webhook",
    SANITY_STUDIO_PROJECT_ID: "fixture-gallery",
    SANITY_STUDIO_DATASET: "fixture",
    SANITY_WRITE_TOKEN: "fixture-sanity-token",
    OPENAI_API_KEY: "fixture-model-token",
    OPENAI_API_ENDPOINT: "https://speedance.pro/v1/responses",
    OPENAI_VISION_MODEL: "gpt-6.1-sol",
    OPENAI_VISION_FALLBACK_MODEL: "",
    OPENAI_VISION_IMAGE_DETAIL: "",
    OPENAI_STORY_MODEL: "",
    OPENAI_STORY_FALLBACK_MODEL: "",
    OPENAI_STORY_IMAGE_DETAIL: "",
    ...modelConfig,
  };
  const original = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const mutations = [];
  const requests = [];
  const queries = [];
  const failures = [];
  let mutationCount = 0;
  t.mock.method(console, "warn", (...args) => failures.push(args));
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.hostname === "speedance.pro") {
      assert.equal(options.headers.Authorization, "Bearer fixture-model-token");
      requests.push(JSON.parse(options.body));
      const { status, payload, bodyTimeout, requestId } = modelReplies[requests.length - 1];
      if (bodyTimeout) {
        return new Response(new ReadableStream({
          start(controller) { controller.error(new DOMException("fixture body read timed out", "TimeoutError")); },
        }));
      }
      return Response.json(payload, { status, ...(requestId && { headers: { "x-request-id": requestId } }) });
    }
    assert.equal(url.hostname, "fixture-gallery.api.sanity.io");
    assert.equal(options.headers.Authorization, "Bearer fixture-sanity-token");
    if (url.pathname.includes("/data/query/")) {
      const query = url.searchParams.get("query");
      queries.push(query);
      if (query.includes('_type == "story"')) return Response.json({ result: [] });
      assert.match(query, /_rev/);
      const dataset = focusData ?? classificationData ?? proposalData;
      if (dataset) {
        assert.equal(url.searchParams.get("perspective"), "raw");
        const params = {};
        for (const [key, value] of url.searchParams) if (key.startsWith("$")) params[key.slice(1)] = JSON.parse(value);
        const result = await evaluate(parse(query), { dataset, params });
        return Response.json({ result: await result.get() });
      }
      if (storyDraft) {
        assert.equal(url.searchParams.get("perspective"), "raw");
        assert.equal(JSON.parse(url.searchParams.get("$id")), draftRequestId);
        assert.match(query, /runId == \$runId/);
        if (JSON.parse(url.searchParams.get("$runId")) !== runId) return Response.json({ result: null });
        return Response.json({ result: {
          _id: draftRequestId, _rev: "queued-revision", photoId: "test-photo",
          runId, photoExists: true, prompt: "从潮水写起", policy,
          input: {
            title: "潮退之后", caption: "岩石上的积水映着天空", location: "海边",
            date: "2026-10-11", subjects: ["ocean"], imageUrl: "https://cdn.sanity.io/images/new-frame.jpg",
          },
        } });
      }
      return Response.json({ result: {
        _id: "test-photo", _rev: "queued-revision", title: "fixture", sourceFilename: "fixture.jpg",
        imageUrl: asset.url, assetId: asset._id, hotspot, aiClassification: { generateStory }, ...before,
        ...(mutationCount ? {
          _rev: "editor-revision", aiClassification: mutations[0].patch.set.aiClassification, ...concurrent,
        } : {}),
      } });
    }
    assert.match(url.pathname, /\/data\/mutate\//);
    mutations.push(...JSON.parse(options.body).mutations);
    if (++mutationCount === 1) {
      return Response.json({ results: [{ document: { _rev: "claimed-revision" } }] }, { status: claimStatus });
    }
    if (mutationCount === 2 && concurrent) return Response.json({}, { status: 409 });
    if (mutations.at(-1)?.patch?.setIfMissing) return Response.json({}, { status: hotspotStatus });
    if (url.searchParams.get("returnDocuments") === "true") {
      return Response.json({ results: [{ document: { ...photo, _rev: "approved-revision", image: approvedImage } }] }, { status: finishStatus });
    }
    return Response.json({}, { status: finishStatus });
  });

  const response = {
    status(code) { this.code = code; return this; },
    headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    send(body) { this.body = JSON.parse(body); },
  };
  const body = proposalData ? { action: "createGalleryProposal", id: "drafts.studio-creation-" + runId, runId } :
    focusData ? focusRequest : storyDraft
    ? { action: "generateStoryDraft", id: draftRequestId, runId: storyRunId }
    : { photoId };
  const headers = storyDraft || focusData || proposalData ? {} : { "x-ai-webhook-secret": config.AI_WEBHOOK_SECRET };
  await handler({ method: "POST", headers, body }, response);
  return { response, mutations, requests, queries, failures };
}

const unavailable = { status: 502, payload: { error: { message: "Untrusted provider response" } } };

test("the private workbench sends every selected photo at high detail, including on fallback", async t => {
  const story = reply({ ...importStory, cover: 2 });
  const exhibition = reply({ ...importStory, english: "Coast", cover: 1, chapters: [{ title: "Coast", frames: [1, 2] }] });
  for (const [mode, count, replies, models] of [
    ["story", 2, [story], ["gpt-6.3-astra"]],
    ["story", 24, [unavailable, story], ["gpt-6.3-astra", "gpt-6.1-sol"]],
    ["exhibition", 2, [exhibition], ["gpt-6.1-sol"]],
    ["exhibition", 24, [unavailable, exhibition], ["gpt-6.1-sol", "gpt-5.6-sol"]],
  ]) {
    await t.test(`${mode} with ${count} photos via ${models.join(" / ")}`, async sub => {
      const ids = Array.from({ length: count }, (_, i) => "photo-" + i);
      const collection = ids.flatMap(id => [
        { _type: "photo", _id: id, _rev: "photo-v1", image: { asset: { _ref: "asset-" + id, _type: "reference" } } },
        { _type: "sanity.imageAsset", _id: "asset-" + id, url: `https://cdn.sanity.io/images/fixture-gallery/fixture/${id}.jpg` },
      ]);
      const job = {
        _type: "galleryCreationRequest", _id: "drafts.studio-creation-" + runId, _rev: "queued",
        _updatedAt: new Date().toISOString(), status: "queued", runId, consent: true, mode,
        ids, selectedRevisions: ids.map(() => "photo-v1"),
      };
      const { response, requests, mutations } = await runWorker(sub, {
        proposalData: [job, ...collection], modelReplies: replies,
      });
      assert.equal(response.body.status, "complete");
      assert.deepEqual(requests.map(req => req.model), models);
      for (const request of requests) {
        const content = request.input[0].content;
        const images = content.filter(part => part.type === "input_image");
        assert.deepEqual(images.map(part => part.detail), ids.map(() => "high"));
        assert.equal(new Set(images.map(part => part.image_url)).size, count);
        assert.equal(content[0].text.includes("第一人称"), mode === "story");
      }
      assert.equal(JSON.parse(mutations[1].patch.set.proposal).model, models.at(-1));
    });
  }
});

test("a model failure records the error without deleting the uploaded photo", async (t) => {
  const { response, mutations, requests } = await runWorker(t, { modelReplies: [unavailable, unavailable] });
  assert.equal(response.code, 200);
  assert.equal(response.body.status, "error");
  assert.equal(requests.length, 2);
  assert.equal(mutations[0].patch.ifRevisionID, "queued-revision");
  assert.equal(mutations.length, 2);
  assert.equal(mutations[1].patch.set.aiClassification.status, "error");
  assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-5.6-sol");
  assert.match(mutations[1].patch.set.aiClassification.error, /502/);
  assert.doesNotMatch(JSON.stringify(mutations), /Untrusted provider response|"delete"/);
});

test("a combined import falls back to the vision model and records it for both the photo and story", async (t) => {
  const output = {
    title: "Fixture image", altText: "A test image", subjects: [{ value: "object", confidence: 0.9 }], conditions: [],
    story: { title: "Fixture story", body: ["An example."], excerpt: "Example" },
  };
  const { response, mutations, requests, queries } = await runWorker(t, {
    generateStory: true, modelConfig: { OPENAI_VISION_FALLBACK_MODEL: "vision-only-fallback" },
    modelReplies: [unavailable, reply(output)],
  });
  assert.equal(response.body.status, "approved");
  assert.deepEqual(requests.map(({ model }) => model), ["gpt-6.3-astra", "gpt-6.1-sol"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["high", "high"]);
  assert.equal(queries.length, 1);
  assert.match(requests[1].input[0].content[1].image_url, /fm=jpg/);
  assert.equal(mutations[0].patch.set.aiClassification.model, "gpt-6.3-astra");
  assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-6.1-sol");
  assert.equal(mutations[1].patch.set.isHidden, undefined);
  assert.equal(mutations[2].createIfNotExists.aiModel, "gpt-6.1-sol");
  assert.match(mutations[2].createIfNotExists._id, /^drafts\.story-ai-/);
  assert.equal(mutations[2].createIfNotExists.publishedAt, undefined);
});

test("requeuing classification with a linked draft skips writing and preserves the story link", async t => {
  const storyId = "story-ai-existing";
  const { response, mutations, requests } = await runWorker(t, {
    before: { aiClassification: { generateStory: true, storyId, prompt: "previous-story-prompt" } },
    modelReplies: [reply({ title: "Reclassified", altText: "Still water", story: null })],
  });
  assert.equal(response.body.status, "approved");
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.1-sol"]);
  assert.doesNotMatch(JSON.stringify(requests), /previous-story-prompt/);
  assert.equal(mutations.length, 2);
  assert.equal(mutations[1].patch.set.aiClassification.storyId, storyId);
});

test("a combined import retries a missing story using the configured story fallback", async t => {
  const { response, mutations, requests } = await runWorker(t, {
    generateStory: true,
    modelConfig: { ...storyOverrides, OPENAI_VISION_FALLBACK_MODEL: "vision-fallback", OPENAI_VISION_IMAGE_DETAIL: "low" },
    modelReplies: [reply({ ...classification, story: null }), reply({ ...classification, story: importStory })],
  });
  assert.equal(response.body.status, "approved");
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.2-sol", "alternate-story-model"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["auto", "auto"]);
  assert.equal(mutations[1].patch.set.aiClassification.model, "alternate-story-model");
  assert.equal(mutations[2].createIfNotExists.aiModel, "alternate-story-model");
});

test("a combined import cannot silently approve incomplete stories or write partial results", async t => {
  for (const [name, first, second] of [
    ["missing title and blank excerpt", { ...importStory, title: undefined }, { ...importStory, excerpt: "   " }],
    ["empty body and absent story", { ...importStory, body: ["   "] }, undefined],
  ]) {
    await t.test(name, async sub => {
      const { response, mutations, requests } = await runWorker(sub, {
        generateStory: true, modelReplies: [first, second].map(story => reply({ ...classification, story })),
      });
      assert.deepEqual(requests.map(req => req.model), ["gpt-6.3-astra", "gpt-6.1-sol"]);
      assert.equal(response.body.status, "error");
      assert.equal(mutations.length, 2);
      assert.deepEqual(Object.keys(mutations[1].patch.set), ["aiClassification"]);
      assert.equal(mutations[1].patch.set.aiClassification.status, "error");
      assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-6.1-sol");
    });
  }
});

const annotated = {
  ...classification, caption: "model caption", primarySubject: "mountain",
  subjects: [{ value: "mountain" }, { value: "ocean" }], conditions: [{ value: "day" }],
};

test("classification claims only published photos and honors stricter draft consent before sending", async t => {
  const published = {
    ...photo, _rev: "published", aiEnabled: true, aiLocation: "exact", geo: { visibility: "exact" },
    place: { _type: "reference", _ref: "place-region" }, spot: "specific-spot", aiClassification: { status: "queued" },
  };
  const place = { _id: "place-region", _type: "place", title: "general-place" };
  const draft = { ...published, _id: "drafts.test-photo", _rev: "draft" };
  const version = { ...published, _id: "versions.release.test-photo", _rev: "version" };
  for (const [name, candidates, photoId, allowed] of [
    ["disabled in draft", [published, { ...draft, aiEnabled: false }], photo._id, null],
    ["replacement in draft", [published, { ...draft, image: { asset: { _ref: "other" } } }], photo._id, null],
    ["removed in draft", [published, { ...draft, image: {} }], photo._id, null],
    ["only draft", [draft], draft._id, null],
    ["release version", [version], version._id, null],
    ["no pending edit", [published], photo._id, [true, true]],
    ["draft disables location", [published, { ...draft, aiLocation: "none" }], photo._id, [false, false]],
    ["draft allows only region", [published, { ...draft, aiLocation: "place" }], photo._id, [true, false]],
    ["draft hides map", [published, { ...draft, geo: { visibility: "private" } }], photo._id, [true, false]],
    ["published policy wins", [{ ...published, aiLocation: "none" }, draft], photo._id, [false, false]],
    ["unrelated release", [published, { ...version, aiEnabled: false }], photo._id, [true, true]],
  ]) {
    await t.test(name, async sub => {
      const { requests, mutations, response } = await runWorker(sub, {
        classificationData: [...candidates, asset, place], photoId, modelReplies: [reply(annotated)],
      });
      assert.equal(response.code, 200);
      if (!allowed) {
        assert.equal(response.body.status, "empty");
        assert.equal(requests.length, 0);
        assert.equal(mutations.length, 0);
        return;
      }
      assert.equal(response.body.status, "approved");
      assert.equal(mutations[0].patch.id, photo._id);
      assert.equal(mutations[0].patch.ifRevisionID, "published");
      const context = JSON.stringify(requests[0]);
      assert.deepEqual([context.includes("general-place"), context.includes("specific-spot")], allowed);
    });
  }
});

test("classification rebases once without trampling edits during inference", async t => {
  const { response, mutations, requests } = await runWorker(t, {
    before: { subjects: ["mountain"] },
    concurrent: { subjects: ["city"], title: "my title", caption: "my caption", altText: "my alt" },
    modelReplies: [reply(annotated)],
  });
  assert.equal(response.body.status, "approved");
  assert.equal(requests.length, 1);
  assert.equal(mutations[1].patch.ifRevisionID, "claimed-revision");
  const final = mutations[2].patch;
  assert.equal(final.ifRevisionID, "editor-revision");
  assert.deepEqual(final.set.subjects, ["city", "ocean"]);
  for (const field of ["title", "caption", "altText", "primarySubject"]) assert.ok(!(field in final.set));
});

test("locked metadata remains unchanged and the AI proposal stays available", async t => {
  const { mutations } = await runWorker(t, {
    before: { aiLocks: { title: true, caption: true, altText: true, tags: true } }, modelReplies: [reply(annotated)],
  });
  assert.deepEqual(Object.keys(mutations[1].patch.set), ["aiClassification"]);
  assert.equal(mutations[1].patch.set.aiClassification.caption, "model caption");
});

test("an edited image or revoked AI permission cannot receive stale classification", async t => {
  for (const concurrent of [{ assetId: "other" }, { aiEnabled: false }]) {
    await t.test(JSON.stringify(concurrent), async sub => {
      const { mutations, response } = await runWorker(sub, { concurrent, modelReplies: [reply(annotated)] });
      assert.equal(response.body.status, "error");
      assert.deepEqual(Object.keys(mutations[2].patch.set), ["aiClassification"]);
    });
  }
});

test("stale completions do not overwrite a newly queued task", async t => {
  const { response, mutations } = await runWorker(t, {
    concurrent: { aiClassification: { status: "queued" } }, modelReplies: [reply(annotated)],
  });
  assert.equal(response.body.status, "skipped");
  assert.equal(mutations.length, 2);
});

test("disabling AI prevents inference, including manual draft and focus jobs", async t => {
  for (const args of [
    { before: { aiEnabled: false } },
    { storyDraft: true, policy: { aiEnabled: false } },
    { focusData: [focusJob, { ...photo, aiEnabled: false }, asset] },
  ]) {
    await t.test(Object.keys(args)[0], async sub => {
      const { requests } = await runWorker(sub, args);
      assert.equal(requests.length, 0);
    });
  }
});

test("model context omits raw coordinates, unrelated stories and unauthorized location details", async t => {
  for (const [aiLocation, visibility, place, spot] of [
    [undefined, "exact", true, false], ["none", "exact", false, false],
    ["exact", "private", true, false], ["exact", "approximate", true, false], ["exact", "exact", true, true],
  ]) {
    await t.test(String(aiLocation) + visibility, async sub => {
      const { requests, queries } = await runWorker(sub, {
        generateStory: true,
        before: { place: "general-place", spot: "specific-spot", location: "22.23987,114.23456",
          geo: { visibility }, aiLocation }, modelReplies: [reply({ ...annotated, story: importStory })],
      });
      const input = JSON.stringify(requests[0]);
      assert.equal(input.includes("general-place"), place);
      assert.equal(input.includes("specific-spot"), spot);
      assert.ok(!input.includes("22.23987"));
      assert.ok(!queries.some(query => query.includes('_type == "story"')));
    });
  }
});

test("a competing worker claim does not call the model again", async (t) => {
  const { response, mutations, requests } = await runWorker(t, { claimStatus: 409 });
  assert.equal(response.body.status, "skipped");
  assert.equal(mutations.length, 1);
  assert.equal(requests.length, 0);
});

test("a response body timeout falls back without requesting story examples for a photo-only import", async (t) => {
  const output = JSON.stringify({ title: "Fixture image", altText: "A test image" });
  const { response, requests, queries, failures } = await runWorker(t, {
    generateStory: false, modelConfig: storyOverrides,
    modelReplies: [{ bodyTimeout: true }, { status: 200, payload: {
      output_text: "",
      output: [{ content: [{ type: "output_text", text: output.slice(0, 20) }, { type: "output_text", text: output.slice(20) }] }],
    } }],
  });
  assert.equal(response.body.status, "approved");
  assert.equal(failures[0][1].reason, "timeout");
  assert.deepEqual(requests.map(({ model }) => model), ["gpt-6.1-sol", "gpt-5.6-sol"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["high", "high"]);
  assert.ok(queries.every((query) => !query.includes('_type == "story"')));
  assert.match(requests[0].input[0].content[0].text, /story 必须为 null/);
});

test("an incomplete model reply falls back and reports the provider request ID", async (t) => {
  const requestId = "bcfdc0fe-73a5-4b83-8524-7354a6a46105";
  const { response, failures } = await runWorker(t, { modelReplies: [
    { status: 200, payload: { status: "incomplete", output_text: '{"title":' }, requestId },
    { status: 200, payload: { output_text: '{"title":"Fixture","altText":"Sample"}' } },
  ] });
  assert.equal(response.body.status, "approved");
  assert.equal(failures[0][1].reason, "incomplete-response");
  assert.equal(failures[0][1].requestId, requestId);
  assert.doesNotMatch(JSON.stringify(failures), /fixture-model-token|output_text/);
});

test("an invalid structured reply falls back without overwriting photo fields", async (t) => {
  const { response, failures, mutations } = await runWorker(t, { modelReplies: [
    { status: 200, payload: { output_text: '{"title":"Invalid"' } },
    { status: 200, payload: { output_text: '{"title":"Fixture","altText":"Sample"}' } },
  ] });
  assert.equal(response.body.status, "approved");
  assert.equal(failures[0][1].reason, "invalid-json");
  assert.equal(mutations[1].patch.set.title, "Fixture");
});

for (const status of [401, 403, 429]) {
  test(`a story import does not retry a provider ${status} response`, async t => {
    const { response, requests, mutations } = await runWorker(t, {
      generateStory: true, modelReplies: [{ status, payload: unavailable.payload }],
    });
    assert.equal(response.body.status, "error");
    assert.deepEqual(requests.map(req => req.model), ["gpt-6.3-astra"]);
    assert.equal(mutations.length, 2);
    assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-6.3-astra");
    assert.doesNotMatch(JSON.stringify(mutations), /Untrusted provider response/);
  });
}

test("a model refusal is saved without attempting another model", async (t) => {
  const { response, requests, failures } = await runWorker(t, { generateStory: true, modelReplies: [
    { status: 200, payload: { output: [{ content: [{ type: "refusal", refusal: "Fixture refusal" }] }] } },
  ] });
  assert.equal(response.body.status, "error");
  assert.equal(requests.length, 1);
  assert.equal(failures[0][1].reason, "refusal");
  assert.doesNotMatch(JSON.stringify(failures), /Fixture refusal/);
});

const storyReply = { status: 200, payload: { output_text: JSON.stringify({
  photoTitle: "潮水留下的天空",
  title: "一小块天空", excerpt: "水面留下了一小块天空。", body: ["我看着水里的天空随潮水慢慢退去。"],
}) } };

test("regeneration uses the current edit and writes a title suggestion and a linked story draft", async (t) => {
  const { response, mutations, requests, queries } = await runWorker(t, { storyDraft: true, modelReplies: [storyReply] });
  const storyId = `story-ai-${runId}`;
  assert.deepEqual(response.body, { id: draftRequestId, status: "complete", storyId });
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.3-astra"]);
  assert.equal(queries.length, 1);
  assert.ok(!queries[0].includes('_type == "story"'));
  const [text, image] = requests[0].input[0].content;
  assert.equal(image.detail, "high");
  assert.equal(new URL(image.image_url).searchParams.get("q"), "90");
  for (const context of ["潮退之后", "岩石上的积水映着天空", "2026-10-11", "海洋", "从潮水写起"]) {
    assert.ok(text.text.includes(context));
  }
  assert.match(image.image_url, /new-frame\.jpg/);
  assert.deepEqual(requests[0].text.format.schema.required, ["photoTitle", "title", "excerpt", "body"]);
  assert.equal(mutations[0].patch.ifRevisionID, "queued-revision");
  assert.equal(mutations[1].patch.ifRevisionID, "claimed-revision");
  assert.equal(mutations[1].patch.set.photoTitle, "潮水留下的天空");
  assert.ok(mutations.filter(({ patch }) => patch).every(({ patch }) => patch.id === draftRequestId));
  const draft = mutations[2].createIfNotExists;
  assert.equal(draft._id, `drafts.${storyId}`);
  assert.equal(draft._type, "story");
  assert.equal(draft.aiModel, "gpt-6.3-astra");
  assert.equal(draft.title, "一小块天空");
  assert.equal(draft.coverPhoto._ref, "test-photo");
  assert.equal(draft.body[0].children[0].text, "我看着水里的天空随潮水慢慢退去。");
});

test("the model retries when it only changes punctuation in the current photo name", async (t) => {
  const duplicate = { status: 200, payload: { output_text: JSON.stringify({
    ...JSON.parse(storyReply.payload.output_text), photoTitle: "《潮退之后》",
  }) } };
  const { response, mutations, failures, requests } = await runWorker(t, {
    storyDraft: true, modelReplies: [duplicate, storyReply],
  });
  assert.equal(response.body.status, "complete");
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.3-astra", "gpt-6.1-sol"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["high", "high"]);
  assert.equal(mutations[2].createIfNotExists.aiModel, "gpt-6.1-sol");
  assert.equal(failures[0][1].reason, "missing-new-photo-title");
  assert.equal(mutations[1].patch.set.photoTitle, "潮水留下的天空");
});

test("a failed story request respects the story configuration and creates no draft", async (t) => {
  const { response, mutations, requests } = await runWorker(t, {
    storyDraft: true, modelConfig: storyOverrides, modelReplies: [unavailable, unavailable],
  });
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.2-sol", "alternate-story-model"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["auto", "auto"]);
  assert.equal(response.body.status, "error");
  assert.deepEqual(mutations.map(({ patch }) => patch.id), [draftRequestId, draftRequestId]);
  assert.match(mutations[1].patch.set.error, /502/);
  assert.deepEqual(mutations[1].patch.unset, ["input", "prompt"]);
});

test("a duplicate delivery cannot claim the story request twice", async (t) => {
  const { response, mutations, requests } = await runWorker(t, { storyDraft: true, claimStatus: 409 });
  assert.equal(response.body.status, "skipped");
  assert.equal(mutations.length, 1);
  assert.equal(requests.length, 0);
});

test("the direct Studio route cannot start a job with the wrong private run ID", async (t) => {
  const { response, mutations, requests } = await runWorker(t, {
    storyDraft: true, storyRunId: "718503d6-4033-49fb-a970-6c94c3721d58",
  });
  assert.equal(response.body.status, "empty");
  assert.equal(mutations.length, 0);
  assert.equal(requests.length, 0);
});

test("an expired worker cannot commit a draft after the request is retried", async (t) => {
  const { response, mutations } = await runWorker(t, { storyDraft: true, finishStatus: 409, modelReplies: [storyReply] });
  assert.equal(response.body.status, "skipped");
  assert.equal(mutations[1].patch.ifRevisionID, "claimed-revision");
  assert.equal(mutations[2].createIfNotExists._id, `drafts.story-ai-${runId}`);
  assert.equal(mutations[3].patch.ifRevisionID, "claimed-revision");
});

test("one classification can add a revision-guarded hotspot without replacing the image", async t => {
  const { response, mutations, requests, queries } = await runWorker(t, {
    generateStory: true, modelReplies: [reply({ ...classification, story: importStory })],
  });
  assert.equal(response.body.status, "approved");
  assert.deepEqual(requests.map(req => req.model), ["gpt-6.3-astra"]);
  assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-6.3-astra");
  assert.equal(mutations[2].createIfNotExists.aiModel, "gpt-6.3-astra");
  assert.match(queries[0], /image\.asset\._ref/);
  assert.match(queries[0], /image\.hotspot/);
  assert.ok(requests[0].text.format.schema.required.includes("focalPoint"));
  assert.match(requests[0].input[0].content[0].text, /左上角/);
  assert.equal(mutations[2].createIfNotExists._type, "story");
  assert.deepEqual(mutations[3].patch, {
    id: photo._id, ifRevisionID: "approved-revision",
    setIfMissing: { "image.hotspot": { _type: "sanity.imageHotspot", ...point, width: 0.16, height: 0.16 } },
  });
});

test("an edge suggestion stays inside the original and a concurrent edit wins", async t => {
  const { response, mutations, requests } = await runWorker(t, {
    modelReplies: [reply({ ...classification, focalPoint: { x: 0, y: 1 } })], hotspotStatus: 409,
  });
  assert.equal(response.body.status, "approved");
  assert.equal(requests.length, 1);
  assert.equal(mutations.length, 3);
  const { x, y, width, height } = mutations[2].patch.setIfMissing["image.hotspot"];
  assert.ok(width > 0 && height > 0 && x - width / 2 >= 0 && y + height / 2 <= 1);
});

for (const [reason, options, focalPoint = point] of [
  ["a pre-existing hotspot", { hotspot: { x: 0.5, y: 0.5 } }],
  ["a manual hotspot added during analysis", { approvedImage: { ...image, hotspot: point } }],
  ["an asset replacement", { approvedImage: { asset: { _ref: "another-image" } } }],
  ["an outside point", {}, { x: 1.01, y: 0.5 }],
  ["a string coordinate", {}, { x: "0.4", y: 0.1 }],
  ["a missing coordinate", {}, { x: 0.5 }],
  ["no suggestion", {}, null],
]) {
  test(`classification ignores focus after ${reason}`, async t => {
    const { mutations, response, requests } = await runWorker(t, { ...options, modelReplies: [reply({ ...classification, focalPoint })] });
    assert.equal(response.body.status, "approved");
    assert.equal(requests.length, 1);
    assert.equal(mutations.length, 2);
    assert.doesNotMatch(JSON.stringify(mutations), /hotspot|focalPoint/);
  });
}

test("a private Studio request can suggest focus for a draft-only photo without editing it", async t => {
  const draft = { ...photo, _id: "drafts.test-photo", image: { ...image, hotspot: point } };
  const { response, mutations, requests, queries } = await runWorker(t, {
    focusData: [focusJob, draft, asset],
    modelReplies: [reply({ focalPoint: { ...point, extra: "ignored" }, title: "ignored" })],
  });
  assert.equal(response.code, 200);
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.deepEqual(response.body, { status: "complete", focalPoint: point });
  assert.equal(queries.length, 1);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].text.format.name, "photo_focus");
  assert.deepEqual(Object.keys(requests[0].text.format.schema.properties), ["focalPoint"]);
  const input = new URL(requests[0].input[0].content[1].image_url);
  assert.equal(input.origin + input.pathname, asset.url);
  assert.equal(input.searchParams.get("fit"), "max");
  assert.equal(mutations.length, 2);
  assert.ok(mutations.every(({ patch }) => patch.id === focusJob._id));
  assert.equal(mutations[0].patch.ifRevisionID, focusJob._rev);
  assert.equal(mutations[0].patch.set.status, "processing");
  assert.equal(mutations[1].patch.ifRevisionID, "claimed-revision");
  assert.deepEqual(mutations[1].patch.set, response.body);
});

test("focus-only inference retries invalid coordinates using the configured fallback", async t => {
  const { response, requests, failures } = await runWorker(t, {
    focusData: focusDocuments, modelConfig: storyOverrides,
    modelReplies: [reply({ focalPoint: { x: null, y: 2 } }), reply({ focalPoint: point })],
  });
  assert.deepEqual(requests.map(request => request.model), ["gpt-6.1-sol", "gpt-5.6-sol"]);
  assert.deepEqual(requests.map(req => req.input[0].content[1].detail), ["high", "high"]);
  assert.equal(failures[0][1].reason, "invalid-focus");
  assert.deepEqual(response.body, { status: "complete", focalPoint: point });
});

for (const [reason, options] of [
  ["extra image URL", { focusRequest: { ...focusBody, imageUrl: "https://example.com/other.jpg" } }],
  ["non-private request", { focusRequest: { ...focusBody, id: "ai-focus-request-test-photo" } }],
  ["malformed run ID", { focusRequest: { ...focusBody, runId: "123" } }],
  ["unmatched run ID", { focusRequest: { ...focusBody, runId: "718503d6-4033-49fb-a970-6c94c3721d58" } }],
  ["unrelated photo ID", { focusData: [{ ...focusJob, photoId: "different" }, photo, asset] }],
  ["unrelated task type", { focusData: [{ ...focusJob, _type: "photoStoryRequest" }, photo, asset] }],
  ["expired task", { focusData: [{ ...focusJob, _updatedAt: "2022-01-01T00:00:00Z" }, photo, asset] }],
  ["already processed task", { focusData: [{ ...focusJob, status: "complete" }, photo, asset] }],
  ["a concurrent claim", { claimStatus: 409 }],
  ["no owning photo", { focusData: [focusJob, asset] }],
  ["an asset no longer used in the draft", { focusData: [...focusDocuments, { ...photo, _id: "drafts.test-photo", image: {} }] }],
  ["foreign asset", { focusData: [focusJob, photo, { ...asset, url: asset.url.replace("fixture-gallery", "other") }] }],
]) {
  test(`focus-only inference rejects ${reason} before sending an image`, async t => {
    const { response, mutations, requests } = await runWorker(t, { focusData: focusDocuments, ...options });
    assert.ok([401, 409].includes(response.code));
    assert.equal(requests.length, 0);
    assert.ok(mutations.every(({ patch }) => patch.id === focusJob._id));
    assert.doesNotMatch(JSON.stringify(response.body), /fixture|runId|focalPoint/);
  });
}

test("a superseded focus request does not return a suggestion", async t => {
  const { response, requests } = await runWorker(t, {
    focusData: focusDocuments, finishStatus: 409, modelReplies: [reply({ focalPoint: point })],
  });
  assert.equal(requests.length, 1);
  assert.equal(response.code, 409);
  assert.equal(response.body.focalPoint, undefined);
});

test("a failed focus request never discloses provider output or credentials", async t => {
  const { response, requests, mutations } = await runWorker(t, {
    focusData: focusDocuments, modelReplies: [{ status: 403, payload: unavailable.payload }],
  });
  assert.equal(requests.length, 1);
  assert.equal(response.code, 502);
  assert.equal(mutations[1].patch.set.status, "error");
  assert.doesNotMatch(JSON.stringify([mutations, response.body]), /fixture-|Untrusted provider|403|photoTitle|story/);
});
