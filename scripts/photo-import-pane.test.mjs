import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { evaluate, parse } from "groq-js";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

async function importQueue(overrides) {
  const result = await build({
    entryPoints: ["sanity/components/PhotoImportDashboard.tsx"], format: "cjs", platform: "node",
    bundle: true, write: false, jsx: "automatic", loader: { ".css": "empty" },
    external: ["react", "sanity", "exifr", "./liveVideo", "./mapSuggestionRequest"],
  });
  const require = createRequire(import.meta.url);
  const module = { exports: {} };
  Function("module", "exports", "require", result.outputFiles[0].text)(
    module, module.exports, name => overrides[name] ?? require(name),
  );
  return module.exports.PhotoImportDashboard;
}

function localQueue(store) {
  const success = result => {
    const request = { result };
    queueMicrotask(() => request.onsuccess());
    return request;
  };
  const db = {
    close() {},
    transaction(_, mode) {
      const tx = {
        objectStore: () => ({
          put: row => store.set(row.id, row),
          delete: id => store.delete(id),
          getAll: () => success([...store.values()]),
        }),
      };
      if (mode === "readwrite") queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  return { open: () => success(db) };
}

test("a Studio queue survives reload, sends only opted-in settings, retries failures and links the original batch", async t => {
  const { window } = new JSDOM("<!doctype html><body><div></div></body>", { url: "https://fixture.invalid/studio" });
  const { document } = window;
  const drafts = new Map();
  let root;
  t.after(async () => { if (root) await act(async () => root.unmount()); window.close(); });
  window.indexedDB = localQueue(drafts);
  const globals = { window, document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const sent = [], docs = [], navigation = [], suggestions = [];
  const client = {
    config: () => ({ projectId: "fixture", dataset: "test" }),
    async fetch(query, params = {}) { return (await evaluate(parse(query), { dataset: docs, params })).get(); },
    observable: { assets: { upload: (_, file) => ({
      subscribe({ next, error }) {
        sent.push(file.name);
        if (file.name === "B.jpg" && sent.length === 2) error(new Error("interrupted"));
        else next({ type: "response", body: { document: { _id: "image-" + file.name[0] } } });
        return { unsubscribe() {} };
      },
    }) } },
    transaction() {
      const pending = [];
      return { create(row) { pending.push(row); return this; }, async commit() { docs.push(...pending); } };
    },
  };
  let editor = "owner";
  const pane = await importQueue({
    sanity: { useClient: () => client, useCurrentUser: () => ({ id: editor }) },
    "sanity/structure": { usePaneRouter: () => ({ replaceCurrent: route => navigation.push(route) }) },
    exifr: {
      parse: async () => ({ DateTimeOriginal: "2026:05:02 00:20:41+08:00" }),
      gps: async file => file.name.startsWith("E") ? undefined : { latitude: 0, longitude: 12.34 },
    },
    "./mapSuggestionRequest": {
      requestMapSuggestion: async (_, id, { importBatch }) => {
        suggestions.push({ id, importBatch, count: docs.length });
        throw Error("temporarily unavailable");
      },
    },
  });
  const { createRoot } = await import("react-dom/client");
  async function mount() {
    if (root) await act(async () => root.unmount());
    root = createRoot(document.querySelector("div"));
    await act(async () => root.render(createElement(pane)));
  }
  const button = text => {
    const control = [...document.querySelectorAll("button")].find(item => item.textContent === text);
    assert.ok(control, "Missing button " + text + ", got " + document.body.textContent);
    return control;
  };
  const click = node => act(async () => node.click());
  await mount();
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { value: [new File(["a"], "A.jpg"), new File(["bb"], "B.jpg")] });
  await act(async () => input.dispatchEvent(new window.Event("change", { bubbles: true })));
  assert.equal(drafts.size, 2);
  editor = "other";
  await mount();
  assert.equal(document.querySelectorAll("article").length, 0);
  editor = "owner";
  await mount();
  assert.equal(document.querySelectorAll("article").length, 2);
  assert.deepEqual(sent, []);
  await click(button("继续导入 2 张照片"));
  assert.equal(docs.length, 1);
  assert.equal(docs[0].isHidden, true);
  assert.equal(docs[0].geo.latitude, 0);
  assert.equal(docs[0].capturedLocal, "2026-05-02T00:20:41");
  assert.equal(docs[0].geo.visibility, "private");
  assert.equal(docs[0].aiClassification, undefined);
  assert.equal(drafts.size, 1);
  await mount();
  const check = document.querySelector(".gallery-import-settings input[type=checkbox]");
  await click(check);
  await click(button("只重试失败的 1 项"));
  assert.deepEqual(sent, ["A.jpg", "B.jpg", "B.jpg"]);
  assert.equal(docs.length, 2);
  assert.equal(docs[1].aiClassification.status, "queued");
  assert.equal(docs[1].aiLocation, "place");
  assert.ok(docs[0].importBatch);
  assert.equal(docs[0].importBatch, docs[1].importBatch);
  assert.equal(drafts.size, 0);
  await click(button("查看本批照片"));
  assert.deepEqual(navigation, [{ id: "photos.all", params: { batch: docs[0].importBatch } }]);

  // Simulate page suspension mid-transfer, with a second unsubmitted file.
  // Only the file from the active run can automatically resume.
  const scope = "fixture.test.owner";
  const key = "sanity-photo-import-session." + scope;
  const session = {
    ...JSON.parse(window.localStorage.getItem(key)), active: true, activeIds: ["C"],
    itemIds: ["C", "D"], batchId: "interrupted-batch", phase: "uploading",
    options: { visibility: "approximate", aiLocation: "none", aiEnabled: true, isHidden: true },
  };
  for (const id of ["C", "D"]) drafts.set(id, {
    id, title: id, slug: id.toLowerCase(), scope, status: id === "C" ? "uploading" : "pending",
    exif: id === "C" ? {} : { latitude: 12, longitude: 0 }, file: new File([id], id + ".jpg"),
  });
  window.localStorage.setItem(key, JSON.stringify(session));
  await mount();
  assert.deepEqual(sent, ["A.jpg", "B.jpg", "B.jpg", "C.jpg"]);
  assert.equal(docs[2].importBatch, "interrupted-batch");
  assert.equal(docs[2].aiClassification.status, "queued");
  assert.equal(docs[2].aiLocation, "none");
  assert.equal(docs[2].geo.visibility, "approximate");
  assert.deepEqual([...drafts.keys()], ["D"]);
  assert.deepEqual(suggestions, []);

  // Restoring an old batch with AI classification enabled is not consent to
  // send another thumbnail. Explicitly enabling AI now offers the new setting.
  const checks = () => document.querySelectorAll(".gallery-import-settings input[type=checkbox]");
  assert.equal(checks()[1].checked, false);
  await click(checks()[0]);
  await click(checks()[0]);
  assert.equal(checks()[1].checked, true);
  const next = document.querySelector('input[type="file"]');
  Object.defineProperty(next, "files", { value: [
    new File(["ee"], "E.jpg"), new File(["fff"], "F.jpg"), new File(["ee"], "E-copy.jpg"),
  ] });
  await act(async () => next.dispatchEvent(new window.Event("change", { bubbles: true })));
  assert.match(document.body.textContent, /整批入库后会尝试定位/);
  await click(checks()[1]);
  assert.equal(checks()[0].checked, true);
  assert.doesNotMatch(document.body.textContent, /整批入库后会尝试定位/);
  await click(checks()[1]);
  await click(button("导入 4 张照片"));
  assert.equal(docs.length, 6);
  assert.deepEqual(suggestions, [{ id: "photo-import-image-E", importBatch: docs[4].importBatch, count: 6 }]);
  assert.equal(drafts.size, 0);
  assert.match(document.body.textContent, /1 张生成失败/);
  assert.match(document.body.textContent, /已导入 3 张照片，跳过 1 张重复照片/);
  assert.deepEqual(docs.find(row => row._id === "photo-import-image-E").geo, { visibility: "approximate" });

  // Interrupted after the photo without GPS was saved. Complete the reference
  // upload before requesting a suggestion for the earlier, opted-in photo.
  suggestions.length = 0;
  drafts.set("G", {
    id: "G", title: "G", slug: "g", scope, status: "uploading",
    exif: { latitude: 0, longitude: 4 }, file: new File(["g"], "G.jpg"),
  });
  window.localStorage.setItem(key, JSON.stringify({
    ...session, activeIds: ["G"], itemIds: ["G"], options: { ...session.options, suggestLocations: true },
    pendingLocations: ["photo-import-image-E"],
  }));
  await mount();
  assert.deepEqual(suggestions, [{ id: "photo-import-image-E", importBatch: session.batchId, count: 7 }]);
  assert.deepEqual(JSON.parse(window.localStorage.getItem(key)).pendingLocations, []);
});
