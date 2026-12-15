import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement as h, StrictMode } from "react";

const require = createRequire(import.meta.url);
const code = await build({
  stdin: { contents: `export * from "./sanity/components/GiftNoteInput";
    export * from "./sanity/schemaTypes/photoGift";`, resolveDir: process.cwd() },
  platform: "node", format: "cjs", bundle: true, write: false, jsx: "automatic",
  external: ["sanity", "@sanity/ui", "react", "./giftNoteRequest", "../components/LazyInputs"],
});

const item = (_key, fields = {}) => ({ _key, enabled: true, photo: { _ref: _key }, ...fields });
const generated = (photoId, text) => ({ notePhotoId: photoId, note: text, noteGenerated: text });
const identity = value => value;

async function fixture(t, rows) {
  const { window } = new JSDOM("<main></main>");
  const { document } = window;
  let root;
  const restore = [];
  for (const [key, value] of Object.entries({ window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    restore.push(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  t.after(async () => {
    if (root) await act(async () => root.unmount());
    window.close();
    restore.forEach(fn => fn());
  });
  const form = { rows, documentId: "drafts.siteSettings-main", granted: true, open: rows[0]?._key };
  const requests = [], patches = [];
  const client = {};
  const modules = {
    sanity: {
      defineArrayMember: identity, defineField: identity,
      useClient: () => client,
      useFormValue: () => form.documentId,
      useDocumentPairPermissions: () => [{ granted: form.granted }, form.checking],
      set: (value, path) => ({ type: "set", value, path }),
      unset: path => ({ type: "unset", path }),
    },
    "@sanity/ui": { Button: ({ text, onClick }) => h("button", { onClick }, text) },
    "../components/LazyInputs": {},
    "./giftNoteRequest": {
      requestGiftNote(_client, photoId, refresh) {
        const pending = Promise.withResolvers();
        requests.push({ photoId, refresh, ...pending });
        return pending.promise;
      },
    },
  };
  const module = { exports: {} };
  Function("module", "exports", "require", code.outputFiles[0].text)(module, module.exports, name => modules[name] ?? require(name));
  const { GiftNoteInput, GiftPhotosInput, photoGiftField } = module.exports;
  const { createRoot } = await import("react-dom/client");
  root = createRoot(document.querySelector("main"));
  function onChange(changes) {
    for (const patch of [changes].flat()) {
      const [{ _key }, name] = patch.path;
      patches.push({ _key, name, value: patch.value });
      assert.ok(form.rows.some(row => row._key === _key), "patch must address an existing row by key");
      form.rows = form.rows.map(row => row._key === _key ? { ...row, [name]: patch.value } : row);
    }
    draw();
  }
  function draw() {
    const current = form.rows.find(row => row._key === form.open);
    root.render(h(StrictMode, {}, h(GiftPhotosInput, {
      value: form.rows, onChange, readOnly: form.readOnly,
      renderDefault: () => current && h(GiftNoteInput, {
        path: ["photoGift", "items", { _key: current._key }, "note"],
        elementProps: {
          value: current.note ?? "",
          onChange: event => onChange({ path: [{ _key: current._key }, "note"], value: event.target.value }),
        },
        renderDefault: props => h("textarea", props.elementProps),
      }),
    })));
  }
  const render = (fields = {}) => act(async () => { Object.assign(form, fields); draw(); });
  const click = name => act(async () => {
    const target = name ? [...document.querySelectorAll("button")].find(button => button.textContent === name)
      : document.querySelector("input[type=checkbox]");
    assert.ok(target, name || "自动生成");
    target.click();
  });
  const type = value => act(async () => {
    const area = document.querySelector("textarea");
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(area, value);
    area.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  return { form, requests, patches, render, click, type, document, photoGiftField };
}

test("selection drafts once per photo, even after dialog close and reorder, without disturbing manual text", async t => {
  const { render, form, requests, document } = await fixture(t, [item("a", { photo: undefined })]);
  await render();
  assert.equal(document.querySelector("input").checked, true);
  assert.equal(requests.length, 0);
  await render({ rows: [item("a", { question: "你也去过吗？" }), item("b", { note: "我写的" }), item("c")] });
  assert.deepEqual(requests.map(r => [r.photoId, r.refresh]), [["a", false], ["c", false]]);
  await render({ open: null, rows: form.rows.toReversed() });
  assert.match(document.body.textContent, /正在起草 2 份/);
  await act(async () => { requests[1].resolve("C"); requests[0].resolve("A"); });
  assert.deepEqual(form.rows, [item("c", generated("c", "C")), item("b", { note: "我写的" }),
    item("a", { question: "你也去过吗？", ...generated("a", "A") })]);
  assert.equal(requests.length, 2);
  assert.equal(document.body.textContent, "");
});

test("late results cannot cross a photo change, A to B to A, deletion or an external edit", async t => {
  const a = item("a");
  const { render, requests, patches, form } = await fixture(t, [a, item("removed"), item("edited")]);
  await render();
  await render({ rows: [item("a", { photo: { _ref: "b" } }), item("edited", { note: "远端手写" })] });
  await render({ rows: [a, form.rows[1]] });
  assert.deepEqual(requests.map(r => r.photoId), ["a", "removed", "edited", "b", "a"]);
  await act(async () => { for (const request of requests.slice(0, -1)) request.resolve("过期"); });
  assert.equal(patches.length, 0);
  await act(async () => requests.at(-1).resolve("新稿"));
  assert.deepEqual(form.rows, [item("a", generated("a", "新稿")), item("edited", { note: "远端手写" })]);
});

test("typing, clearing and toggling off win over in-flight generation and never refill an intentional blank", async t => {
  const { render, requests, type, form, click, document } = await fixture(t, [item("a")]);
  await render();
  await type("手写");
  await act(async () => requests[0].resolve("过期"));
  assert.equal(form.rows[0].note, "手写");
  assert.equal(form.rows[0].noteAuto, false);
  await type("");
  assert.equal(requests.length, 1);
  await click();
  assert.equal(requests.length, 2);
  await click();
  await act(async () => requests[1].resolve("过期"));
  assert.equal(form.rows[0].note, "");
  await click();
  await act(async () => requests[2].resolve("新稿"));
  assert.equal(document.querySelector("textarea").value, "新稿");
  await type("");
  assert.equal(form.rows[0].noteAuto, false);
  assert.equal(requests.length, 3);
});

test("a replacement clears only untouched generated copy, errors await explicit retry, refresh preserves the draft on failure", async t => {
  const { render, requests, click, document, form } = await fixture(t, [
    item("new", generated("old", "旧稿")), item("edited", { ...generated("old", "旧稿"), note: "改过的" }),
  ]);
  await render();
  assert.equal(form.rows[0].note, undefined);
  assert.equal(form.rows[1].note, "改过的");
  await act(async () => requests[0].reject(new Error("暂时离线。")));
  await render();
  assert.match(document.body.textContent, /暂时离线/);
  assert.equal(requests.length, 1);
  await click("重试");
  assert.equal(requests[1].refresh, true);
  await act(async () => requests[1].resolve("草稿"));
  await click("换一版");
  assert.equal(requests[2].refresh, true);
  await act(async () => requests[2].reject(new Error("断网。")));
  assert.equal(form.rows[0].note, "草稿");
  await click("重试");
  await act(async () => requests[3].resolve("另一版"));
  assert.equal(form.rows[0].note, "另一版");
  await render({ open: "edited" });
  assert.equal(document.querySelector("button"), null);
});

test("only editable site settings allow generation and revoking access invalidates existing requests", async t => {
  const { render, requests, patches } = await fixture(t, [item("a"), item("off", { noteAuto: false })]);
  await render({ granted: false });
  await render({ granted: true, checking: true });
  await render({ checking: false, readOnly: true });
  await render({ readOnly: false, documentId: "versions.release.siteSettings-main" });
  assert.equal(requests.length, 0);
  await render({ documentId: "siteSettings-main" });
  assert.equal(requests.length, 1);
  await render({ granted: false });
  await act(async () => requests[0].resolve("过期"));
  assert.equal(patches.length, 0);
});

test("published active entries need a completed, handwritten or intentionally omitted note", async t => {
  const { photoGiftField } = await fixture(t, []);
  const member = photoGiftField.fields.find(field => field.name === "items").of[0];
  assert.equal(member.initialValue.noteAuto, true);
  const validate = photoGiftField.validation({ custom: identity });
  const check = (items, enabled = true) => validate({ enabled, items }, {
    getClient: () => ({ fetch: async (_query, params) => params.ids }),
  });
  assert.equal(await check([item("a")], false), true);
  assert.equal(await check([item("a", { noteAuto: false }), item("b", generated("b", "自动")),
    item("c", { note: "手写" }), item("d", { enabled: false })]), true);
  assert.deepEqual((await check([item("a")]))[0].path, ["items", 0, "note"]);
  assert.match((await check([item("a", { ...generated("old", "旧稿"), noteAuto: false })]))[0].message, /另一张/);
});
