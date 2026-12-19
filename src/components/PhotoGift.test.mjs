import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { renderToString } from "react-dom/server";

async function compileGift(dev, demo) {
  const bundle = await build({
    entryPoints: ["src/components/PhotoGift.tsx"], format: "cjs", platform: "node",
    bundle: true, write: false, jsx: "automatic", loader: { ".css": "empty" }, external: ["react"],
    define: {
      "import.meta.env.DEV": JSON.stringify(dev),
      "import.meta.env.VITE_PHOTO_GIFT_DEMO": JSON.stringify(String(demo)),
    },
  });
  const entry = {};
  Function("module", "require", bundle.outputFiles[0].text)(entry, createRequire(import.meta.url));
  return entry.exports.PhotoGift;
}
const PhotoGift = await compileGift(false, false);
const LocalGift = await compileGift(true, true);

async function mount(t, respond, search = "", Component = PhotoGift, origin = "https://example.test") {
  const { window } = new JSDOM("<main></main>", { url: origin + "/about" + search });
  const { document } = window;
  let root;
  t.after(async () => {
    if (root) await act(async () => root.unmount());
    window.close();
  });
  for (const [key, value] of Object.entries({ window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const fetch = t.mock.method(globalThis, "fetch", respond);
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.querySelector("main"));
  await act(async () => root.render(createElement(Component)));
  const submit = () => act(async () => document.querySelector("form").requestSubmit());
  async function open() {
    await act(async () => document.querySelector(".photo-gift__open").click());
    return document.querySelector("input");
  }
  return { document, window, fetch, submit, open };
}

test("a local demo validates and animates without sending an address or calling any API", async t => {
  const { document, window, open, submit, fetch } = await mount(t, () => assert.fail("unexpected request"),
    "", LocalGift, "http://127.0.0.1:5174");
  const input = await open();
  input.value = "missing-domain";
  await submit();
  assert.equal(input.getAttribute("aria-invalid"), "true");
  const timer = t.mock.method(window, "setTimeout", () => 1);
  input.value = "photo@example.invalid";
  await submit();
  assert.ok(document.querySelector(".photo-gift__mail"));
  assert.notEqual(document.activeElement, input);
  assert.equal(input.value, "");
  assert.equal(timer.mock.callCount(), 1);
  await act(async () => timer.mock.calls[0].arguments[0]());
  assert.match(document.querySelector(".photo-gift__result").textContent, /未发送邮件/);
  assert.match(document.querySelector("[role=status]").textContent, /未发送邮件/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a demo requires development, explicit opt-in and loopback outside Studio", async t => {
  const local = "http://localhost:5174";
  for (const [name, component, origin, search, calls] of [
    ["production build", await compileGift(false, true), local, "", 1],
    ["development without opt-in", await compileGift(true, false), local, "", 1],
    ["non-local origin", LocalGift, "https://example.test", "", 1],
    ["Studio preview", LocalGift, local, "?studio-preview=1", 0],
  ]) {
    await t.test(name, async child => {
      const { document, fetch } = await mount(child, async () => Response.json({ enabled: false }),
        search, component, origin);
      assert.equal(document.querySelector(".photo-gift"), null);
      assert.equal(fetch.mock.callCount(), calls);
    });
  }
});

test("no gift form in static markup or with a disabled endpoint", async t => {
  assert.equal(renderToString(createElement(PhotoGift)), "");
  const { document, fetch } = await mount(t, () => Promise.resolve(Response.json({ enabled: false })));
  assert.equal(document.querySelector(".photo-gift"), null);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, "/api/photo-gift");
  assert.equal(options.cache, "no-store");
});

test("Studio previews do not contact the gift endpoint", async t => {
  const { document, fetch } = await mount(t, () => Promise.reject(), "?studio-preview=1");
  assert.equal(document.querySelector(".photo-gift"), null);
  assert.equal(fetch.mock.callCount(), 0);
});

test("an unavailable gift check leaves the invitation hidden", async t => {
  const { document } = await mount(t, async () => { throw new Error("offline"); });
  assert.equal(document.querySelector("main").childElementCount, 0);
});

test("opening focuses the field, outside clicks dismiss only empty fields, and Escape restores focus", async t => {
  const { document, window, fetch, open } = await mount(t, async () => Response.json({ enabled: true }));
  assert.equal(document.querySelector("input"), null);
  assert.equal(document.querySelector("button").textContent, "领取照片");
  const outside = () => act(async () => document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
  assert.equal(await open(), document.activeElement);
  await outside();
  assert.equal(document.querySelector("input"), null);
  const input = await open();
  input.value = "draft";
  await outside();
  assert.equal(document.activeElement, input);
  const escape = () => act(async () =>
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await act(async () => document.querySelector(".photo-gift__help").click());
  await escape();
  assert.equal(document.querySelector("#gift-privacy").hidden, true);
  assert.equal(document.activeElement, input);
  await escape();
  assert.equal(document.activeElement, document.querySelector(".photo-gift__open"));
  assert.equal((await open()).value, "");
  assert.equal(fetch.mock.callCount(), 1);
});

test("email, help and submit share one row with a screen reader label and no permanent note", async t => {
  const { document, open, window } = await mount(t, async () => Response.json({ enabled: true }));
  const input = await open();
  const toggle = document.querySelector("[aria-controls=gift-privacy]");
  const explanation = document.querySelector("#gift-privacy");
  assert.equal(input.placeholder, "你的邮箱");
  assert.equal(input.labels[0].textContent, input.placeholder);
  assert.ok(input.labels[0].classList.contains("sr-only"));
  assert.equal(input.nextElementSibling, toggle);
  assert.equal(toggle.nextElementSibling.type, "submit");
  assert.equal(toggle.getAttribute("aria-label"), "邮箱怎么用");
  assert.equal(toggle.textContent.trim(), "");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(explanation.hidden, true);
  assert.equal(input.getAttribute("aria-describedby"), "gift-response");
  assert.equal(input.form.lastElementChild.contains(input), true);
  assert.equal(input.form.parentElement.nextElementSibling.textContent, "");
  assert.equal(input.form.parentElement.nextElementSibling.nextElementSibling, null);
  assert.equal(document.querySelector("button[type=submit]").getAttribute("aria-label"), "寄给我");
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(explanation.hidden, false);
  assert.ok(explanation.compareDocumentPosition(input) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.match(explanation.textContent, /30 天可领一次.*不会订阅/);
  assert.equal(input.getAttribute("aria-describedby"), "gift-privacy gift-response");
  await act(async () => toggle.click());
  assert.equal(explanation.hidden, true);
});

test("a rejected address returns to the active form and retains the address for correction", async t => {
  const { document, open, submit } = await mount(t, async (_, { method }) =>
    method === "POST" ? Response.json({ status: "invalid" }, { status: 400 }) : Response.json({ enabled: true }));
  const input = await open();
  input.value = "name@example.test";
  input.blur();
  await submit();
  assert.equal(input.form.hasAttribute("inert"), false);
  assert.equal(document.activeElement, input);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.equal(input.value, "name@example.test");
  assert.equal(document.querySelector(".photo-gift__result"), null);
});

test("offline validation allows a retry but pending confirmation does not", async t => {
  const { open, window, document, submit, fetch } = await mount(t, async (_, { method }) =>
    method === "POST" ? Response.json({ status: "pending" }, { status: 202 }) : Response.json({ enabled: true }));
  const input = await open();
  Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
  input.value = "reader@example.test";
  await submit();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(input.readOnly, false);
  Reflect.deleteProperty(window.navigator, "onLine");
  await submit();
  assert.equal(input.readOnly, true);
  assert.match(document.querySelector(".photo-gift__result").textContent, /正在确认/);
  assert.equal(document.querySelector(".photo-gift__result [pathLength]"), null);
  assert.match(document.querySelector("[role=status]").textContent, /无需重复提交/);
  await submit();
  assert.equal(fetch.mock.callCount(), 2);
});

test("About validates locally, sends once, reports success and clears the address", async t => {
  const pending = Promise.withResolvers();
  const { document, open, window, fetch, submit } = await mount(t, async (_, { method }) =>
    method === "POST" ? pending.promise : Response.json({ enabled: true }));
  const input = await open();
  assert.equal(input.labels[0].textContent, "你的邮箱");
  await act(async () => document.querySelector("[aria-controls=gift-privacy]").click());
  assert.equal(document.querySelector("#gift-privacy").hidden, false);
  input.value = "a@b";
  await submit();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.equal(document.activeElement, input);
  input.value = "reader@example.test";
  const form = input.form;
  await act(async () => { form.requestSubmit(); form.requestSubmit(); });
  assert.equal(fetch.mock.callCount(), 2);
  const [url, options] = fetch.mock.calls[1].arguments;
  assert.equal(url, "/api/photo-gift");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.deepEqual(JSON.parse(options.body), { email: input.value });
  assert.equal(document.querySelector("button[type=submit]").disabled, true);
  assert.ok(document.querySelector(".photo-gift__mail"));
  assert.equal(document.querySelector(".photo-gift__result"), null);
  assert.equal(form.hasAttribute("inert"), true);
  await act(async () => pending.resolve(Response.json({ status: "accepted" }, { status: 202 })));
  assert.equal(input.value, "");
  assert.equal(document.querySelector("form"), null);
  assert.match(document.querySelector(".photo-gift__result").textContent, /已收到请求/);
  assert.equal(document.querySelector(".photo-gift__mail"), null);
  assert.match(document.querySelector("[role=status]").textContent, /垃圾邮件/);
  assert.equal(window.localStorage.length, 0);
  assert.equal(window.sessionStorage.length, 0);
});

test("definite failures allow retry, rate limits expire and ambiguous sends stay locked", async t => {
  const responses = [
    Response.json({ enabled: true }),
    Response.json({ status: "failed" }, { status: 503 }),
    Response.json({ status: "limited" }, { status: 429, headers: { "Retry-After": "47" } }),
  ];
  const { document, window, open, submit, fetch } = await mount(t, async () => {
    if (!responses.length) throw new Error("response lost");
    return responses.shift();
  });
  const input = await open();
  const button = document.querySelector("button[type=submit]");
  input.value = "reader@example.test";
  await submit();
  assert.equal(input.value, "reader@example.test");
  assert.equal(button.disabled, false);
  const timer = t.mock.method(window, "setTimeout", () => 1);
  await submit();
  assert.equal(button.disabled, true);
  const [release, ms] = timer.mock.calls[0].arguments;
  assert.equal(ms, 47000);
  await act(async () => release());
  assert.equal(button.disabled, false);
  await submit();
  assert.match(document.querySelector("[role=status]").textContent, /无需重复提交/);
  assert.equal(button.disabled, true);
  assert.equal(input.value, "reader@example.test");
  await submit();
  assert.equal(fetch.mock.callCount(), 4);
});
