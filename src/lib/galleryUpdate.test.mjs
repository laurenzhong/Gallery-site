import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { galleryUpdateDate, watchGalleryUpdate } from "./galleryUpdate.ts";

test("gallery dates use Shanghai midnight, independent of the visitor's time zone", () => {
  assert.equal(galleryUpdateDate("2025-12-31T15:59:59.999Z"), "2025-12-31");
  assert.equal(galleryUpdateDate("2025-12-31T16:00:00Z"), "2026-01-01");
  assert.equal(galleryUpdateDate("2026-01-01T00:00:00+09:00"), "2025-12-31");
  for (const invalid of [null, undefined, 0, "", "junk", "2026-02-30T08:00:00Z", "2026-01-01T00:00:00"]) {
    assert.equal(galleryUpdateDate(invalid), null);
  }
});

function footer(t, observe = true) {
  const { window } = new JSDOM("<footer></footer>", { pretendToBeVisual: true });
  const { document } = window;
  Object.assign(globalThis, { window, document });
  let intersection;
  if (observe) window.IntersectionObserver = class {
    constructor(callback) { intersection = callback; }
    observe(element) { assert.equal(element.tagName, "FOOTER"); }
    disconnect() { intersection = undefined; }
  };

  const requests = [];
  const dates = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    requests.push({ url, options, resolve, reject });
    return promise;
  });
  const stop = watchGalleryUpdate(document.querySelector("footer"), date => dates.push(date));
  t.after(() => {
    stop();
    window.close();
    delete globalThis.window;
    delete globalThis.document;
  });
  return {
    requests, dates, stop,
    near: isIntersecting => intersection?.([{ isIntersecting }]),
    visible(visible) {
      Object.defineProperty(document, "hidden", { value: !visible, configurable: true });
      document.dispatchEvent(new window.Event("visibilitychange"));
    },
    restore: type => window.dispatchEvent(new window.PageTransitionEvent(type, { persisted: true })),
    reconnect: () => window.dispatchEvent(new window.Event("online")),
  };
}

test("defer until near the footer, coalesce scroll events and refresh on restored pages", async t => {
  const page = footer(t);
  page.near(false);
  page.reconnect();
  assert.equal(page.requests.length, 0);
  page.near(true);
  page.near(false);
  page.near(true);
  const first = page.requests[0];
  assert.equal(first.url, "/gallery-update.json");
  assert.equal(first.options.cache, "no-store");
  first.resolve(Response.json({ updatedAt: "2026-01-02T12:00:00Z" }));
  await setImmediate();
  page.near(false);
  page.near(true);
  assert.equal(page.requests.length, 1);
  page.restore("pagehide");
  page.restore("pageshow");
  page.visible(true);
  assert.equal(page.requests.length, 2);
  page.requests[1].resolve(Response.json({ updatedAt: "2025-10-01T00:00:00Z" }));
  await setImmediate();
  assert.deepEqual(page.dates, ["2026-01-02", "2026-01-02"]);
});

test("ignore late responses after a hidden tab resumes or the footer unmounts", async t => {
  const page = footer(t);
  page.near(true);
  page.visible(false);
  assert.ok(page.requests[0].options.signal.aborted);
  page.visible(true);
  page.requests[1].resolve(Response.json({ updatedAt: "2026-04-10T04:30:00Z" }));
  page.requests[0].resolve(Response.json({ updatedAt: null }));
  await setImmediate();
  page.reconnect();
  page.stop();
  assert.ok(page.requests[2].options.signal.aborted);
  page.requests[2].resolve(Response.json({ updatedAt: "2026-04-11T12:00:00Z" }));
  page.reconnect();
  await setImmediate();
  assert.equal(page.requests.length, 3);
  assert.deepEqual(page.dates, ["2026-04-10"]);
});

test("no observer, empty data or network failures never imply a date, and reconnection can recover", async t => {
  const page = footer(t, false);
  await setImmediate();
  for (const response of [Response.json({ updatedAt: null }), new Response("<html>"), new Response("", { status: 503 })]) {
    page.requests.at(-1).resolve(response);
    await setImmediate();
    page.reconnect();
  }
  page.requests.at(-1).reject(new Error("Offline"));
  await setImmediate();
  page.reconnect();
  page.requests.at(-1).resolve(Response.json({ updatedAt: "2026-05-01T16:00:00Z" }));
  await setImmediate();
  assert.deepEqual(page.dates, [null, null, null, null, "2026-05-02"]);
});
