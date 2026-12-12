import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "./image-dispatch.mjs";

const env = { SANITY_WEBHOOK_SECRET: "test-only", GALLERY_ACTIONS_TOKEN: "test-token" };
const url = "https://example.org/sanity";
const body = '{"_type":"story", "ref":"untrusted"}';

function webhook(time = Date.now(), payload = body) {
  const mac = createHmac("sha256", env.SANITY_WEBHOOK_SECRET).update(time + "." + body).digest("base64url");
  return new Request(url, {
    method: "POST", body: payload, headers: { "sanity-webhook-signature": "t=" + time + ",v1=" + mac },
  });
}

function mockGithub(t, { status = 204, runs = [] } = {}) {
  const posts = [];
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(options.redirect, "manual");
    const workflow = "https://api.github.com/repos/laurenzhong/Gallery-site/actions/workflows/publish-gallery-images.yml";
    if (!options.method) {
      assert.equal(endpoint, workflow + "/runs?branch=master&per_page=10");
      return Response.json({ workflow_runs: runs });
    }
    assert.equal(options.method, "POST");
    assert.equal(endpoint, workflow + "/dispatches");
    posts.push(JSON.parse(options.body));
    return new Response(null, { status });
  });
  return posts;
}

test("signed CMS event forces a refresh even when the release stays unchanged", async t => {
  const posts = mockGithub(t);
  assert.equal((await worker.fetch(webhook(), env)).status, 202);
  assert.deepEqual(posts, [{ ref: "master", inputs: { source: "sanity", refresh_site: true } }]);
});

test("rejects unsigned, stale, altered or misrouted requests before contacting GitHub", async t => {
  mockGithub(t);
  for (const request of [new Request(url, { method: "POST" }), webhook(Date.now() - 301000),
    webhook(Date.now() + 301000), webhook(Date.now(), body + " ")]) {
    assert.equal((await worker.fetch(request, env)).status, 401);
  }
  assert.equal((await worker.fetch(new Request(url), env)).status, 405);
  assert.equal((await worker.fetch(new Request(url + "/other"), env)).status, 404);
  assert.equal((await worker.fetch(webhook(), {})).status, 503);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Cron checks master without forcing a Vercel build or displacing a pending refresh", async t => {
  const runs = [{ status: "in_progress" }, { status: "queued" }];
  const posts = mockGithub(t, { runs });
  await worker.scheduled({}, env);
  assert.equal(posts.length, 0);
  runs.splice(0, 2, { status: "completed" });
  await worker.scheduled({}, env);
  assert.deepEqual(posts, [{ ref: "master", inputs: { source: "cloudflare", refresh_site: false } }]);
});

test("GitHub errors cause a retryable webhook response and a failed scheduled event", async t => {
  mockGithub(t, { status: 403 });
  assert.equal((await worker.fetch(webhook(), env)).status, 503);
  await assert.rejects(worker.scheduled({}, env), /HTTP 403/);
});

test("GitHub redirects fail closed without resending authorization", async t => {
  mockGithub(t, { status: 302 });
  assert.equal((await worker.fetch(webhook(), env)).status, 503);
  assert.equal(fetch.mock.callCount(), 1);
});
