import assert from "node:assert/strict";
import test from "node:test";
import { giftRecordsHandler } from "./photo-gift-records-api.mjs";

const id = "d16a2167-fc9e-4bcf-951a-31a5a1b1aede";
const env = { VERCEL_ENV: "production", VITE_SANITY_PROJECT_ID: "gallery", PHOTO_GIFT_OWNER_ID: "owner1234" };
const owner = { id: "owner1234", roles: [{ name: "editor" }, { name: "administrator" }] };
const headers = {
  host: "www.queenstown.top", origin: "https://www.queenstown.top",
  "content-type": "application/json", authorization: "Bearer studio-session",
};
const list = { action: "list", page: 1 };
const email = "collector@example.org";
const row = {
  id, maskedEmail: "c***@example.org", photoId: "sea", time: 1790000000,
  status: "accepted", suppressed: false, hasEmail: true,
};
const data = {
  page: 1, pages: 2, totalRows: 22,
  rows: [{ ...row, email, recipientHash: "private" }],
  stats: { total: 21, today: 2, pending: 1, photos: [
    { photoId: "sea", count: 19 }, { photoId: "unlisted", count: 2 },
  ] },
};
const photos = [{ id: "sea", title: "海面" }, { id: "ridge", title: "山脊" }];

function setup(options = {}) {
  const calls = [];
  const requests = [];
  const handle = giftRecordsHandler({
    env,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return Response.json(owner);
    },
    storage: () => {
      calls.push("storage");
      return {
        listRecords: async page => { calls.push(["list", page]); return data; },
        revealRecord: async key => { calls.push(["reveal", key]); return email; },
        suppressRecord: async (key, stop) => { calls.push(["suppress", key, stop]); return stop; },
      };
    },
    catalog: async () => { calls.push("catalog"); return photos; },
    ...options,
  });
  async function request(body = list, overrides = {}) {
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      end(value) { this.data = JSON.parse(value); },
    };
    await handle({ method: "POST", url: "/api/photo-gift-records", body, headers, ...overrides }, res);
    assert.match(res.headers["Cache-Control"], /no-store/);
    assert.equal(res.headers["Cross-Origin-Resource-Policy"], "same-origin");
    assert.equal(res.headers["Access-Control-Allow-Origin"], undefined);
    assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
    if (res.statusCode !== 200) {
      assert.deepEqual(Object.keys(res.data), ["error"]);
      assert.equal(typeof res.data.error, "string");
    }
    assert.doesNotMatch(JSON.stringify(res.data), /studio-session|owner1234|private/);
    if (body?.action !== "reveal" || res.statusCode !== 200) assert.ok(!JSON.stringify(res.data).includes(email));
    return [res.statusCode, res.data, res.headers];
  }
  return { request, calls, requests };
}

test("only the formal production origin may POST and no header can select the project or owner", async () => {
  const { request, calls, requests } = setup();
  for (const method of ["GET", "HEAD", "OPTIONS", "PATCH"]) {
    const [code, , responseHeaders] = await request(list, { method });
    assert.equal(code, 405);
    assert.equal(responseHeaders.Allow, "POST");
  }
  for (const invalid of [
    { origin: undefined }, { origin: "null" }, { origin: "https://queenstown.top" },
    { origin: "https://preview.example.org", host: "preview.example.org" },
    { host: "preview.example.org", "x-forwarded-host": headers.host },
    { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" },
  ]) {
    assert.equal((await request(list, { headers: { ...headers, ...invalid } }))[0], 403);
  }
  for (const invalid of [{ "content-type": "text/plain" }, { "content-length": "1025" }, { "content-length": "bad" }]) {
    assert.equal((await request(list, { headers: { ...headers, ...invalid } }))[0], 400);
  }
  assert.equal((await request(list, { url: "/api/photo-gift-records?action=reveal" }))[0], 400);
  assert.equal(calls.length + requests.length, 0);
  for (const overrides of [
    { VERCEL_ENV: "preview" }, { VERCEL_ENV: undefined }, { PHOTO_GIFT_OWNER_ID: "" },
    { VITE_SANITY_PROJECT_ID: "project.example.org" }, { VITE_SANITY_PROJECT_ID: undefined },
  ]) {
    const invalid = setup({ env: { ...env, ...overrides } });
    assert.equal((await invalid.request())[0], 503);
    assert.equal(invalid.calls.length + invalid.requests.length, 0);
  }
});

test("accept exactly a positive page or one opaque record ID, never an address or a client-selected status", async () => {
  const { calls, requests, request } = setup();
  for (const body of [null, [], "bad", {}, { action: "list" }, { ...list, project: "alternate" },
    { ...list, page: 0 }, { ...list, page: "1" }, { ...list, page: 1.1 }, { ...list, page: Number.MAX_SAFE_INTEGER + 1 },
    { action: "reveal", email }, { action: "stop", id: "../other" }, { action: "allow", id: id.toUpperCase() },
    { action: "allow", id, suppressed: false },
    { action: "reveal", id: [id] }, { action: "export", id }, { action: "stop", id, token: "other" }]) {
    assert.equal((await request(body))[0], 400);
  }
  assert.equal(calls.length + requests.length, 0);
});

test("device tokens, server credentials, malformed or missing bearer credentials cannot act as a Studio session", async () => {
  const { request, calls, requests } = setup({ env: { ...env, SANITY_WRITE_TOKEN: "service", SANITY_AUTH_TOKEN: "server" } });
  for (const authorization of [undefined, "Basic bad", "Bearer gd1_abcd", "Bearer service", "Bearer server",
    "Bearer a,b", "Bearer a\r\nTest: a", ["Bearer session"], "Bearer " + "s".repeat(8193)]) {
    assert.equal((await request(list, { headers: { ...headers, authorization } }))[0], 401);
  }
  assert.equal(calls.length + requests.length, 0);
});

test("every action requires the exact project user ID, administrator role and a non-robot account", async () => {
  for (const identity of [
    {}, { ...owner, id: "Owner1234", sanityUserId: owner.id }, { ...owner, id: "otherAdmin" },
    { ...owner, roles: [{ name: "editor" }], role: "administrator" }, { ...owner, roles: "administrator" },
    { ...owner, isRobot: true }, { ...owner, isServiceAccount: true }, { ...owner, provider: "robot" },
    { ...owner, type: "serviceAccount" },
  ]) {
    const { request, calls } = setup({ fetchImpl: async () => Response.json(identity) });
    for (const body of [list, { action: "reveal", id }, { action: "stop", id }, { action: "allow", id }]) {
      assert.equal((await request(body))[0], 403);
    }
    assert.deepEqual(calls, []);
  }
});

test("a fresh project-scoped identity check precedes a masked list with withdrawn and zero-count titles", async () => {
  const { calls, requests, request } = setup({ env: { ...env, PHOTO_GIFT_ENABLED: "0" } });
  const [code, result] = await request(list, {
    headers: { ...headers, "content-type": "application/json; charset=UTF-8", "sec-fetch-site": "same-origin" },
  });
  assert.equal(code, 200);
  assert.deepEqual(calls, ["storage", ["list", 1], "catalog"]);
  assert.equal(requests.length, 1);
  const [{ url, init }] = requests;
  assert.equal(url, "https://gallery.api.sanity.io/v2025-02-19/users/me");
  assert.deepEqual(init.headers, { Authorization: headers.authorization });
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.ok(init.signal instanceof AbortSignal);
  assert.deepEqual(result, {
    page: 1, pages: 2, totalRows: 22, rows: [{ ...row, title: "海面" }],
    stats: { total: 21, today: 2, pending: 1, photos: [
      { photoId: "sea", count: 19, title: "海面" }, { photoId: "unlisted", count: 2, title: "unlisted" },
      { photoId: "ridge", count: 0, title: "山脊" },
    ] },
  });
  const outage = setup({ catalog: async () => { throw new Error("private"); } });
  const [, fallback] = await outage.request();
  assert.equal(fallback.rows[0].title, "sea");
  assert.equal(fallback.stats.photos[0].title, "sea");
});

test("only explicit reveal returns the address, and opt-in/out responses reflect the resulting flag", async () => {
  const { request, calls, requests } = setup();
  const root = { headers: { ...headers, host: "queenstown.top", origin: "https://queenstown.top" } };
  const [code, result] = await request({ action: "reveal", id }, root);
  assert.equal(code, 200);
  assert.deepEqual(result, { email });
  for (const action of ["stop", "allow"]) {
    const [changed, state] = await request({ action, id });
    assert.equal(changed, 200);
    assert.deepEqual(state, { suppressed: action === "stop" });
  }
  assert.equal(requests.length, 3);
  assert.deepEqual(calls, ["storage", ["reveal", id], "storage", ["suppress", id, true], "storage", ["suppress", id, false]]);
});

test("expired records and failed providers return only static errors", async () => {
  const gone = setup({ storage: () => ({ revealRecord: async () => null, suppressRecord: async () => null }) });
  for (const action of ["reveal", "stop", "allow"]) assert.equal((await gone.request({ action, id }))[0], 404);
  for (const status of [401, 403, 502]) {
    const rejected = setup({ fetchImpl: async () => Response.json({ error: "private" }, { status }) });
    assert.equal((await rejected.request())[0], status === 502 ? 503 : status);
    assert.equal(rejected.calls.length, 0);
  }
  const failure = () => { throw new Error("private " + email); };
  const offline = setup({ fetchImpl: failure });
  assert.equal((await offline.request())[0], 503);
  assert.equal(offline.calls.length, 0);
  const broken = setup({ storage: failure });
  assert.equal((await broken.request({ action: "reveal", id }))[0], 503);
});
