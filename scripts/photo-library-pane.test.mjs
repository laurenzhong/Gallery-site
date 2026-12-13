import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { evaluate, parse } from "groq-js";
import { createClient } from "@sanity/client";
import { JSDOM } from "jsdom";
import { createElement, act, useState } from "react";

async function loadPane(overrides) {
  const result = await build({
    entryPoints: ["sanity/components/PhotoLibraryDashboard.tsx"], format: "cjs", target: "node22",
    bundle: true, jsx: "automatic", platform: "node", write: false, loader: { ".css": "empty" },
    external: ["react", "sanity"],
  });
  const require = createRequire(import.meta.url);
  const module = { exports: {} };
  Function("module", "exports", "require", result.outputFiles[0].text)(
    module, module.exports, name => overrides[name] ?? require(name),
  );
  return module.exports.PhotoLibraryDashboard;
}

test("library pane uses real query filters, range selection, visibility preview, undo and creation handoff", async t => {
  const dom = new JSDOM("<!doctype html><body><main></main></body>", { url: "https://fixture.invalid/studio" });
  const { window } = dom;
  const { document } = window;
  const globals = {
    window, document, sessionStorage: window.sessionStorage, localStorage: window.localStorage,
    HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const confirms = [];
  window.confirm = message => { confirms.push(message); return true; };
  const photos = Array.from({ length: 50 }, (_, i) => ({
    _id: "p" + String(i).padStart(2, "0"), _type: "photo", _rev: "v0", _createdAt: "2025-12-03",
    title: "照片 " + i, aiClassification: { status: i === 49 ? "error" : "approved" },
  }));
  const docs = [...photos, { _id: "story", _type: "story", title: "晨光", coverPhoto: { _type: "reference", _ref: "p00" } }];
  const sdk = createClient({ projectId: "fixture", dataset: "test", apiVersion: "2025-02-19", useCdn: false });
  const writer = {
    config: () => ({ projectId: "fixture", dataset: "test" }),
    withConfig: () => writer,
    fetch: async (query, params) => (await evaluate(parse(query), { dataset: docs, params })).get(),
    transaction() {
      const tx = sdk.transaction();
      tx.commit = async () => {
        for (const { patch } of tx.serialize()) {
          const row = photos.find(photo => photo._id === patch.id);
          assert.equal(row._rev, patch.ifRevisionID);
          for (const field of patch.unset ?? []) delete row[field];
          Object.assign(row, patch.set ?? {}, { _rev: row._rev + "+" });
        }
      };
      return tx;
    },
  };
  const routes = [];
  const pane = await loadPane({
    sanity: { useClient: () => writer, getPublishedId: id => id, useCurrentUser: () => ({ id: "editor" }) },
    "sanity/router": { useRouter: () => ({ navigate: route => routes.push(route) }) },
    "sanity/structure": {
      usePaneRouter() {
        const [params, setParams] = useState({});
        return { params, setParams, groupIndex: 1, routerPanesState: [[{ id: "photos" }], [{ id: "photos.all" }]] };
      },
    },
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  t.after(() => window.close());
  const button = text => {
    const node = [...document.querySelectorAll("button")].find(button => button.textContent === text);
    assert.ok(node, "Button not found: " + text);
    return node;
  };
  const click = (node, params = {}) => act(async () => {
    node.dispatchEvent(new window.MouseEvent("click", { bubbles: true, ...params }));
  });
  const count = () => document.querySelectorAll("[data-image]").length;
  try {
    await act(async () => { root.render(createElement(pane)); });
    assert.equal(count(), 48);
    await click(button("全选匹配 50 张"));
    assert.match(confirms[0], /尚未加载的 2 张/);
    await click(button("清空选择"));
    await click(document.querySelector('[data-image="p00"]'));
    await click(document.querySelector('[data-image="p02"]'), { shiftKey: true });
    assert.equal(document.querySelectorAll("article[data-selected=true]").length, 3);
    await click(button("批量隐藏"));
    assert.match(document.querySelector("dialog").textContent, /晨光/);
    await click(button("仅隐藏未引用的 2 张"));
    assert.deepEqual(photos.filter(row => row.isHidden).map(row => row._id), ["p01", "p02"]);
    await click(button("撤销「隐藏」"));
    assert.equal(photos.filter(row => row.isHidden).length, 0);
    await click(button("AI 失败"));
    assert.equal(count(), 1);
    await click(document.querySelector('[data-image="p49"]'));
    await act(async () => {
      document.querySelector('[data-image="p49"]').dispatchEvent(new window.KeyboardEvent("keydown", { key: "5", bubbles: true }));
    });
    assert.equal(photos[49].rating, 5);
    await click(button("AI 失败"));
    assert.equal(count(), 48);
    await click(document.querySelector('[data-image="p00"]'));
    await click(document.querySelector('[data-image="p01"]'));
    await click(button("比较 2–4 张"));
    assert.equal(document.querySelectorAll("dialog article").length, 2);
    await click(button("关闭"));
    await click(button("多图创作"));
    assert.deepEqual(routes.at(-1), { panes: [[{ id: "workbench", params: { tab: "create" } }]] });
    assert.deepEqual(JSON.parse(window.sessionStorage.getItem("queenstown.library.selection.v1")), ["p00", "p01"]);
  } finally {
    await act(async () => root.unmount());
  }
});
