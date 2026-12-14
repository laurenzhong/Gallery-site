import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

const require = createRequire(import.meta.url);
const code = await build({
  entryPoints: ["sanity/components/PhotoGiftRecords.tsx"], platform: "node", format: "cjs",
  bundle: true, write: false, jsx: "automatic", loader: { ".css": "empty" },
  external: ["sanity", "react", "lucide-react"],
});
const id = "550e8400-e29b-41d4-a716-446655440000";
const address = "reader@example.test";
const record = {
  id, maskedEmail: "r***@e***.test", photoId: "sea", title: "海岸", time: 1767225600,
  status: "accepted", suppressed: false, hasEmail: true,
};
function listing(row = record, page = 1) {
  return Response.json({
    stats: { total: 20, today: 3, pending: 1, photos: [
      { photoId: "sea", title: "海岸", count: 20 }, { photoId: "new", title: "山野", count: 0 },
    ] },
    page, pages: 2, totalRows: 21, rows: [row],
  });
}

async function fixture(t, reply) {
  const { window } = new JSDOM("<main></main>", { url: "https://gallery.test/studio/gifts" });
  const { document } = window;
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const source = { projectId: "fixture", dataset: "test", currentUser: { roles: [{ name: "administrator" }] } };
  const auth = { token: "test-only" };
  const module = { exports: {} };
  Function("module", "exports", "require", code.outputFiles[0].text)(module, module.exports, name =>
    name === "sanity" ? {
      useSource: () => source,
      useClient: () => ({ config: () => auth }),
      createAuthStore: () => ({ LoginComponent: () => "登录组件" }),
    } : require(name));
  let root;
  t.after(async () => {
    if (root) await act(async () => root.unmount());
    window.close();
  });
  const globals = { window, document, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const body = JSON.parse(opts.body);
    requests.push({ url, opts, body });
    return reply(body);
  });
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.querySelector("main"));
  const render = () => act(async () => root.render(createElement(module.exports.default)));
  const click = label => act(async () => {
    const button = [...document.querySelectorAll("button")].find(b =>
      b.textContent === label || b.getAttribute("aria-label") === label);
    assert.ok(button);
    button.click();
  });
  return { window, document, requests, source, auth, render, click };
}

test("records require a signed-in Studio administrator and reset on session changes", async t => {
  const { render, source, auth, requests, document, click } = await fixture(t, ({ action }) =>
    action === "list" ? listing() : Response.json({ email: address }));
  source.currentUser.roles = [];
  await render();
  assert.match(document.body.textContent, /管理员账号/);
  source.currentUser.roles = [{ name: "administrator" }];
  auth.token = "";
  await render();
  assert.match(document.body.textContent, /登录组件/);
  assert.equal(requests.length, 0);
  auth.token = "a";
  await render();
  await click("查看邮箱");
  assert.ok(document.body.textContent.includes(address));
  auth.token = "b";
  await render();
  assert.equal(document.querySelector("dialog"), null);
  assert.equal(requests.at(-1).opts.headers.Authorization, "Bearer b");
  await click("查看邮箱");
  source.currentUser.roles = [];
  await render();
  assert.ok(!document.body.textContent.includes(address));
  assert.equal(document.querySelector(".gr-row"), null);
});

test("a masked, paginated history reveals only on demand and links Gmail by message ID", async t => {
  const { render, click, requests, document, window } = await fixture(t, ({ action, page }) =>
    action === "list" ? listing({ ...record, status: page === 1 ? "accepted" : "pending" }, page) : Response.json({ email: address }));
  await render();
  assert.match(document.body.textContent, /山野0/);
  assert.match(document.body.textContent, /08:00/);
  assert.ok(document.body.textContent.includes(record.maskedEmail));
  assert.ok(!document.body.innerHTML.includes(address));
  await click("下一页");
  assert.ok(document.querySelector(".gr-delivery .gr-pending"));
  await click("查看邮箱");
  assert.ok(document.querySelector("dialog").textContent.includes(address));
  const link = document.querySelector("dialog a");
  assert.equal(link.target, "_blank");
  assert.equal(link.rel, "noopener noreferrer");
  assert.equal(decodeURIComponent(link.hash), "#search/in:sent rfc822msgid:" + id + "@queenstown.top");
  assert.ok(!link.href.includes("example.test"));
  await click("关闭");
  assert.ok(!document.body.innerHTML.includes(address));
  assert.equal(window.location.href, "https://gallery.test/studio/gifts");
  assert.equal(window.localStorage.length + window.sessionStorage.length, 0);
  assert.deepEqual(requests.map(r => r.body), [
    { action: "list", page: 1 }, { action: "list", page: 2 }, { action: "reveal", id },
  ]);
  for (const { url, opts } of requests) {
    assert.equal(url, "/api/photo-gift-records");
    assert.equal(opts.method, "POST");
    assert.equal(opts.mode, "same-origin");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.cache, "no-store");
    assert.equal(opts.headers.Authorization, "Bearer test-only");
    assert.equal(opts.headers["Content-Type"], "application/json");
  }
});

test("early records have no reveal, and stopping or restoring needs explicit confirmation", async t => {
  let suppressed = false;
  const { click, render, requests, document } = await fixture(t, ({ action }) => {
    if (action === "list") return listing({ ...record, maskedEmail: "", hasEmail: false, suppressed });
    suppressed = action === "stop";
    return Response.json({ suppressed });
  });
  await render();
  await click("查看早期记录");
  assert.match(document.querySelector("dialog a").textContent, /Gmail/);
  await click("关闭");
  await click("停发");
  await click("取消");
  assert.equal(requests.length, 1);
  await click("停发");
  await click("确认停发");
  assert.equal(suppressed, true);
  await click("恢复");
  assert.equal(suppressed, true);
  await click("确认恢复");
  assert.equal(suppressed, false);
  assert.deepEqual(requests.map(r => r.body.action), ["list", "stop", "list", "allow", "list"]);
  assert.equal(requests[1].body.id, id);
});

test("closing aborts in-flight reveal and denied requests clear old records without showing API errors", async t => {
  const pending = Promise.withResolvers();
  let attempt = 0;
  const { render, click, requests, document } = await fixture(t, ({ action }) =>
    action === "list" ? listing() : ++attempt === 1 ? pending.promise : Response.json({ error: address }, { status: 403 }));
  await render();
  await click("查看邮箱");
  await click("关闭");
  assert.equal(requests.at(-1).opts.signal.aborted, true);
  await act(async () => pending.resolve(Response.json({ email: address })));
  assert.ok(!document.body.innerHTML.includes(address));
  await click("查看邮箱");
  assert.match(document.querySelector("[role=alert]").textContent, /管理员/);
  assert.ok(!document.body.innerHTML.includes(address));
  assert.ok(!document.body.textContent.includes(record.maskedEmail));
});
