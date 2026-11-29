import assert from "node:assert/strict";
import test from "node:test";
import handler from "../api/photo-ai.mjs";

const draftRequestId = "drafts.ai-story-request-test-photo";
const runId = "613c7500-3534-4c86-8a0a-650f12e8ba71";

async function runWorker(t, {
  modelReplies = [], claimStatus = 200, finishStatus = 200, generateStory = true, storyDraft = false, storyRunId = runId,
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
    if (url.pathname.includes("/data/query/")) {
      const query = url.searchParams.get("query");
      queries.push(query);
      if (query.includes('_type == "story"')) return Response.json({ result: [] });
      assert.match(query, /_rev/);
      if (storyDraft) {
        assert.equal(url.searchParams.get("perspective"), "raw");
        assert.equal(JSON.parse(url.searchParams.get("$id")), draftRequestId);
        assert.match(query, /runId == \$runId/);
        if (JSON.parse(url.searchParams.get("$runId")) !== runId) return Response.json({ result: null });
        return Response.json({ result: {
          _id: draftRequestId, _rev: "queued-revision", photoId: "test-photo",
          runId, photoExists: true, prompt: "从潮水写起",
          input: {
            title: "潮退之后", caption: "岩石上的积水映着天空", location: "海边",
            date: "2026-10-11", subjects: ["ocean"], imageUrl: "https://cdn.sanity.io/images/new-frame.jpg",
          },
        } });
      }
      return Response.json({ result: {
        _id: "test-photo", _rev: "queued-revision", title: "fixture", sourceFilename: "fixture.jpg",
        imageUrl: "https://cdn.sanity.io/images/fixture.gif", aiClassification: { generateStory },
      } });
    }
    assert.match(url.pathname, /\/data\/mutate\//);
    mutations.push(...JSON.parse(options.body).mutations);
    if (++mutationCount === 1) {
      return Response.json({ results: [{ document: { _rev: "claimed-revision" } }] }, { status: claimStatus });
    }
    return Response.json({}, { status: finishStatus });
  });

  const response = {
    status(code) { this.code = code; return this; },
    setHeader() { return this; },
    send(body) { this.body = JSON.parse(body); },
  };
  const body = storyDraft
    ? { action: "generateStoryDraft", id: draftRequestId, runId: storyRunId }
    : { photoId: "test-photo" };
  const headers = storyDraft ? {} : { "x-ai-webhook-secret": config.AI_WEBHOOK_SECRET };
  await handler({ method: "POST", headers, body }, response);
  return { response, mutations, requests, queries, failures };
}

const unavailable = { status: 502, payload: { error: { message: "Untrusted provider response" } } };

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

test("a temporary outage uses the compatible model and records which model succeeded", async (t) => {
  const output = {
    title: "Fixture image", altText: "A test image", subjects: [{ value: "object", confidence: 0.9 }], conditions: [],
    story: { title: "Fixture story", body: ["An example."], excerpt: "Example" },
  };
  const { response, mutations, requests } = await runWorker(t, {
    modelReplies: [unavailable, { status: 200, payload: { output_text: JSON.stringify(output) } }],
  });
  assert.equal(response.body.status, "approved");
  assert.deepEqual(requests.map(({ model }) => model), ["gpt-6.1-sol", "gpt-5.6-sol"]);
  assert.match(requests[1].input[0].content[1].image_url, /fm=jpg/);
  assert.equal(mutations[1].patch.set.aiClassification.model, "gpt-5.6-sol");
  assert.equal(mutations[1].patch.set.isHidden, undefined);
  assert.equal(mutations[2].createIfNotExists.aiModel, "gpt-5.6-sol");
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
    generateStory: false,
    modelReplies: [{ bodyTimeout: true }, { status: 200, payload: {
      output_text: "",
      output: [{ content: [{ type: "output_text", text: output.slice(0, 20) }, { type: "output_text", text: output.slice(20) }] }],
    } }],
  });
  assert.equal(response.body.status, "approved");
  assert.equal(failures[0][1].reason, "timeout");
  assert.deepEqual(requests.map(({ model }) => model), ["gpt-6.1-sol", "gpt-5.6-sol"]);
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

test("a model refusal is saved without attempting another model", async (t) => {
  const { response, requests, failures } = await runWorker(t, { modelReplies: [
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
  const { response, mutations, requests } = await runWorker(t, { storyDraft: true, modelReplies: [storyReply] });
  const storyId = `story-ai-${runId}`;
  assert.deepEqual(response.body, { id: draftRequestId, status: "complete", storyId });
  const [text, image] = requests[0].input[0].content;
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
  assert.equal(requests.length, 2);
  assert.equal(failures[0][1].reason, "missing-new-photo-title");
  assert.equal(mutations[1].patch.set.photoTitle, "潮水留下的天空");
});

test("a failed story request records its own error and creates no draft", async (t) => {
  const { response, mutations } = await runWorker(t, { storyDraft: true, modelReplies: [unavailable, unavailable] });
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
