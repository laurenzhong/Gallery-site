import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import handler from "../api/home-publication.mjs";

test("homepage revalidation uses the current public result and cache policy", async t => {
  const oldDirectory = process.cwd();
  const root = await mkdtemp(join(tmpdir(), "home-validator-test-"));
  await mkdir(join(root, "dist"));
  const query = "public projection";
  await writeFile(join(root, "dist", "photography-entry.json"), JSON.stringify({
    homePublication: { url: "https://example.invalid/query?query=old", query },
  }));
  process.chdir(root);
  t.after(async () => {
    process.chdir(oldDirectory);
    await rm(root, { recursive: true, force: true });
  });
  let payload = { result: { photos: [{ id: "a" }], notes: { stories: ["one"] } }, ms: 7, syncTags: ["p", "q"] };
  let upstreamStatus = 200;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://example.invalid/query");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { query });
    return new Response(JSON.stringify(payload), { status: upstreamStatus });
  });
  async function request(validator, method = "GET") {
    const response = {
      code: 200, headers: {},
      setHeader(key, value) { this.headers[key] = value; },
      status(code) { this.code = code; return this; },
      end(body) { this.body = body; },
    };
    await handler({ headers: { "if-none-match": validator }, method }, response);
    return response;
  }
  const first = await request();
  const tag = first.headers.ETag;
  assert.equal(first.code, 200);
  assert.equal(first.body, JSON.stringify(payload));
  assert.match(tag, /^W\/"[A-Za-z0-9_-]{43}"$/);
  assert.equal(first.headers["Cache-Control"], "public, max-age=0, must-revalidate");
  assert.equal(first.headers["Vercel-CDN-Cache-Control"], "public, s-maxage=30, stale-while-revalidate=30");
  payload.ms++;
  payload.syncTags.reverse();
  for (const validator of [tag, '"other", ' + tag, tag.slice(2), "*"]) {
    const hit = await request(validator);
    assert.equal(hit.code, 304);
    assert.equal(hit.body, undefined);
    assert.deepEqual(hit.headers, first.headers);
  }
  assert.equal((await request(tag, "HEAD")).code, 304);
  assert.equal((await request(undefined, "HEAD")).body, undefined);
  assert.equal((await request('"unrelated"')).body, JSON.stringify(payload));
  for (const change of [
    () => payload.result.photos.push({ id: "b" }),
    () => payload.result.photos[0].id = "replacement",
    () => payload.result.photos.shift(),
    () => payload.result.notes.stories = [],
    () => payload.syncTags = ["updated"],
  ]) {
    const previousTag = (await request()).headers.ETag;
    change();
    const updated = await request(previousTag);
    assert.equal(updated.code, 200);
    assert.notEqual(updated.headers.ETag, previousTag);
    assert.equal(updated.body, JSON.stringify(payload));
  }
  const currentTag = (await request()).headers.ETag;
  upstreamStatus = 503;
  const failed = await request(currentTag);
  assert.equal(failed.code, 503);
  assert.equal(failed.headers["Cache-Control"], "no-store");
  assert.equal(failed.headers.ETag, undefined);
  upstreamStatus = 200;
  assert.equal((await request(currentTag)).code, 304);
  assert.equal((await request(undefined, "POST")).code, 405);
});
