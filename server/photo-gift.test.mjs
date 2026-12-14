import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { choosePhoto, giftHandler } from "./photo-gift.mjs";
import { authorization, listenForConsent } from "../scripts/authorize-photo-gift.mjs";

const env = {
  VERCEL_ENV: "production", PHOTO_GIFT_ENABLED: "1", GMAIL_CLIENT_ID: "fixture",
  GMAIL_CLIENT_SECRET: "fixture", GMAIL_REFRESH_TOKEN: "fixture",
};
const photos = [{ id: "a", title: "One", url: "first" }, { id: "b", title: "Two", url: "second" }];
const visitor = "photo@example.org";
const headers = { host: "www.queenstown.top", origin: "https://www.queenstown.top",
  "content-type": "application/json", "x-forwarded-for": "192.0.2.45" };

function setup(overrides = {}) {
  const calls = [];
  let active;
  const store = {
    ready: async () => true,
    rate: async ip => { calls.push(["rate", ip]); return true; },
    reserve: async (email, id) => {
      if (active) return { status: "pending" };
      active = id;
      calls.push(["reserve", email, id]);
      return { status: "reserved", previousId: "a" };
    },
    begin: async (email, id, photoId) => {
      calls.push(["begin", email, id, photoId]);
      return "ready";
    },
    finish: async (email, id, outcome) => { calls.push(["finish", email, id, outcome]); },
    pause: async () => calls.push(["pause"]),
  };
  const handle = giftHandler({
    env, storage: () => store, catalog: async () => photos, prepared: async list => list,
    artwork: async () => ({ attachment: "hi", preview: "lo" }),
    send: async message => { calls.push(["send", message]); return "accepted"; },
    ...overrides,
  });
  const request = async (opts = {}) => {
    const response = { headers: {}, setHeader(key, val) { this.headers[key] = val; },
      end(data) { this.data = JSON.parse(data); } };
    await handle({ method: "POST", body: { email: visitor }, headers, ...opts }, response);
    assert.match(response.headers["Cache-Control"], /no-store/);
    assert.ok(!JSON.stringify(response.data).includes(visitor));
    return [response.statusCode, response.data, response.headers];
  };
  return { calls, store, request };
}

test("no submission outside production, with missing credentials, or empty / unprepared collection", async () => {
  for (const settings of [{ env: {} }, { env: { ...env, VERCEL_ENV: "preview" } },
    { env: { ...env, GMAIL_CLIENT_SECRET: "" } }, { env: { ...env, PHOTO_GIFT_ENABLED: "0" } },
    { prepared: async () => [] }, { catalog: async () => [] }, { storage: () => { throw Error(); } }]) {
    const { request, calls } = setup(settings);
    assert.deepEqual((await request({ method: "GET" }))[1], { enabled: false });
    assert.equal((await request())[0], 503);
    assert.ok(!calls.some(([key]) => key === "send"));
  }
});

test("GET on aliases is disabled, same-instance checks coalesce and POST rechecks live photos", async () => {
  let reads = 0;
  const { request, calls } = setup({ catalog: async () => (++reads === 1 ? photos : []) });
  const alias = await request({ method: "GET", headers: { host: "example.vercel.app" } });
  assert.equal(alias[1].enabled, false);
  assert.equal(reads, 0);
  const a = await Promise.all([request({ method: "GET" }), request({ method: "GET" })]);
  assert.ok(a.every(r => r[1].enabled));
  assert.equal(reads, 1);
  assert.equal((await request())[0], 503);
  assert.ok(!calls.some(([key]) => key === "send"));
});

test("same-origin JSON with exactly one address, no header/extra parameters or spoofed network", async () => {
  const { request, calls } = setup();
  assert.deepEqual((await request({ method: "GET" }))[1], { enabled: true });
  assert.equal((await request({ method: "OPTIONS" }))[0], 405);
  for (const change of [{ origin: "https://example.org" }, { host: "attacker.org" },
    { "sec-fetch-site": "cross-site" }, { "content-length": "9999" }, { "content-type": "text/plain" },
    { "x-forwarded-for": "one, two" }]) {
    assert.ok([400, 403].includes((await request({ headers: { ...headers, ...change } }))[0]));
  }
  for (const body of [{}, null, { email: visitor, filename: "x" }, { email: visitor + "\n" },
    { email: [visitor] }, { email: visitor + ",ab@example.org" }]) {
    assert.equal((await request({ body }))[0], 400);
  }
  assert.deepEqual(calls, []);
});

test("one concurrent send, stable id and latest text applied, no repeat if there is another option", async () => {
  let reads = 0;
  const { request, calls } = setup({ catalog: async () => ++reads === 1 ? photos : [photos[0], { ...photos[1], note: "new" }] });
  const results = await Promise.all([request(), request()]);
  assert.deepEqual(results.map(r => r[0]).sort(), [200, 202]);
  const messages = calls.filter(([key]) => key === "send");
  assert.equal(messages.length, 1);
  const message = messages[0][1];
  assert.equal(message.to, visitor);
  assert.equal(message.photo.note, "new");
  assert.equal(message.photo.id, "b");
  assert.equal(message.requestId, calls.find(c => c[0] === "reserve")[2]);
  assert.deepEqual(calls.at(-1), ["finish", visitor, message.requestId, "accepted"]);
  assert.equal(choosePhoto(photos, undefined, n => n - 1).id, "b");
  assert.equal(choosePhoto([photos[0]], "a").id, "a");
});

test("withdrawal, change of image, no file, lost confirmation, rejection and revoked OAuth", async () => {
  for (const [value, expected, outcome] of [
    ["withdrawn",503,"failed"],["replace",503,"failed"],["broken",503,"failed"],
    ["unauthorized",503,"failed"], ["failed",503,"failed"], ["pending",202,"pending"], ["timeout",202,"pending"],
  ]) {
    let reads = 0, sent = false;
    const { request, calls } = setup({
      catalog: async () => {
        if (++reads > 2 && value === "withdrawn") return [];
        if (reads > 2 && value === "replace") return [{ ...photos[1], url: "new" }];
        return photos;
      },
      artwork: async () => value === "broken" ? null : {},
      send: async () => { sent = true; if (value === "timeout") throw Error(); return value; },
    });
    assert.equal((await request())[0], expected);
    assert.equal(sent, !["withdrawn","replace","broken"].includes(value));
    assert.equal(calls.at(-1)[3], outcome);
    assert.equal(calls.some(c => c[0] === "pause"), value === "unauthorized");
  }
});

test("blocked and cooldown cases suppress mail, both rate limits hold, uncertain state never retried", async () => {
  for (const method of ["rate", "reserve", "begin"]) {
    const { store, calls, request } = setup();
    store[method] = async () => ({ rate: false, reserve: { status: "accepted" }, begin: "limited" })[method];
    const [code, result, responseHeaders] = await request();
    if (method === "reserve") {
      assert.equal(code, 200);
      assert.deepEqual(result, { status: "accepted" });
    } else {
      assert.equal(code, 429);
      assert.ok(responseHeaders["Retry-After"]);
    }
    assert.ok(!calls.some(([key]) => key === "send"));
  }
});

test("desktop OAuth binds localhost state and PKCE, checks address and restricts Google scopes", async () => {
  const session = authorization({ client_id: "local", client_secret: "test" }, "http://127.0.0.1:1234/");
  const params = new URL(session.url).searchParams;
  assert.equal(params.get("scope"), "openid email https://www.googleapis.com/auth/gmail.send");
  assert.equal(params.get("access_type"), "offline");
  const callback = new URLSearchParams({ state: params.get("state"), code: "fake" });
  const mock = (wrong = false, more = "") => async (uri, options) => {
    if (uri === "https://oauth2.googleapis.com/token") {
      const challenge = createHash("sha256").update(options.body.get("code_verifier")).digest("base64url");
      assert.equal(challenge, params.get("code_challenge"));
      return Response.json({ access_token: "short", refresh_token: "offline-test", scope: params.get("scope") + more });
    }
    assert.equal(uri, "https://openidconnect.googleapis.com/v1/userinfo");
    return Response.json({ email_verified: true, email: wrong ? visitor : "ethanzhong0411@gmail.com" });
  };
  await assert.rejects(session.redeem(new URLSearchParams({ code: "bad" }), mock()));
  await assert.rejects(session.redeem(callback, mock(true)));
  await assert.rejects(session.redeem(callback, mock(false, " https://mail.google.com/")));
  assert.equal(await session.redeem(callback, mock()), "offline-test");
});

test("loopback keeps working after omitted Gmail consent; retry uses new state and PKCE", async t => {
  const saved = [];
  let calls = 0;
  const scope = "https://www.googleapis.com/auth/gmail.send";
  const login = await listenForConsent({ client_id: "fixture", client_secret: "local" }, token => saved.push(token),
    async url => {
      calls++;
      return url.includes("userinfo")
        ? Response.json({ email_verified: true, email: "ethanzhong0411@gmail.com" })
        : Response.json({ scope: "openid  email " + scope + " ", refresh_token: "example", access_token: "short" });
    });
  t.after(login.close);
  const start = async () => {
    const response = await fetch(login.url, { redirect: "manual" });
    assert.equal(response.status, 302);
    return new URL(response.headers.get("location")).searchParams;
  };
  const callback = (session, scopes) => {
    const url = new URL(session.get("redirect_uri"));
    url.search = new URLSearchParams({ state: session.get("state"), code: "redacted-fixture", scope: scopes });
    return fetch(url);
  };
  const one = await start();
  const html = await (await callback(one, "openid email")).text();
  assert.match(html, /勾选「代表您发送电子邮件」/);
  assert.match(html, /重新打开 Google 授权页/);
  assert.doesNotMatch(html, /redacted-fixture/);
  assert.equal(calls, 0);
  assert.equal(saved.length, 0);
  const two = await start();
  for (const key of ["state", "code_challenge"]) assert.notEqual(one.get(key), two.get(key));
  assert.equal((await callback(one, scope)).status, 404);
  assert.match(await (await callback(two, "openid email " + scope)).text(), /已验证/);
  assert.deepEqual(saved, ["example"]);
  assert.equal(calls, 2);
});
