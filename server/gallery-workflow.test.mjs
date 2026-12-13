import test from "node:test";
import assert from "node:assert/strict";
import { readWorkflow } from "./gallery-workflow.mjs";
import handler from "../api/gallery-workflow.mjs";
import { buildStatus, stepLabel, validBuild } from "../sanity/components/releaseState.ts";

const content = "2026-12-01T11:00:00Z", builtAt = "2026-12-01T12:00:00Z", later = "2026-12-01T13:00:00Z";
const build = { builtAt, production: true, pages: 53, images: 26, stories: 5 };

test("only accepts GET and only returns fixed workflow states and timestamps", async () => {
  const response = { setHeader() {}, end(s) { this.body = s; } };
  await handler({ method: "POST" }, response);
  assert.equal(response.statusCode, 405);
  let calls = 0;
  const read = await readWorkflow(undefined, async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, undefined);
    assert.match(url, /^https:\/\/api.github.com\/repos\/laurenzhong\/Gallery-site\/actions\//);
    if (++calls === 1) {
      assert.match(url, /publish-gallery-images.yml\/runs\?branch=master/);
      return Response.json({ workflow_runs: [
        { id: 50, display_title: "private text", status: "queued", created_at: later, actor: { login: "private name" } },
        { id: 40, display_title: "Gallery images / sanity", status: "completed", conclusion: "failure", updated_at: later },
      ] });
    }
    assert.match(url, /runs\/40\/jobs/);
    return Response.json({ jobs: [{ name: "publish", steps: [
      { name: "Build published image variants", status: "completed", conclusion: "failure", completed_at: content },
      { name: "Verify and publish immutable images", status: "completed", conclusion: "skipped" },
      { name: "Refresh the site's image metadata", status: "completed", conclusion: "success", completed_at: later },
    ] }] });
  });
  assert.equal(calls, 2);
  assert.doesNotMatch(JSON.stringify(read), /private|login|actor|display_title|github|jobs/);
  const [latest, cms] = read.runs;
  assert.equal(stepLabel(latest), "排队中");
  assert.equal(cms.cms, true);
  assert.equal(stepLabel(cms.images), "失败");
  assert.equal(stepLabel(cms.refresh), "成功");
  assert.match(buildStatus(build, content, 5, cms), /尚未看到/);
});

test("workflow, refresh and deployment are independent even without job permission", async () => {
  const job = { id: 1, status: "completed", conclusion: "success", updated_at: content };
  const read = await readWorkflow(undefined, async url =>
    url.includes("/jobs?") ? new Response(null, { status: 403 }) : Response.json({ workflow_runs: [job] }));
  assert.equal(read.runs[0].state, "success");
  assert.equal(read.runs[0].refresh, undefined);
  await assert.rejects(readWorkflow(undefined, async () => new Response(null, { status: 404 })));
  assert.deepEqual(await readWorkflow(undefined, async () => Response.json({ workflow_runs: [] })), { empty: true });
  assert.equal(validBuild(build), true);
  assert.equal(validBuild({ builtAt }), false);
  assert.match(buildStatus(undefined, later, 5), /无法判断/);
  assert.match(buildStatus({ ...build, production: false }, content, 5), /无法据此/);
  assert.match(buildStatus(build, later, 5), /静态页面可能/);
  assert.match(buildStatus(build, content, 4), /当前可见 4 篇/);
  assert.match(buildStatus(build, content, 5), /覆盖/);
});
