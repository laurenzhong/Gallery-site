import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, StrictMode } from "react";
import { usePendingMapPhotos } from "./usePendingMapPhotos.ts";

test("completed tasks fetch missing photos once per run, retry failed reads and isolate clients", async t => {
  const { window } = new JSDOM("<div></div>");
  const { document } = window;
  const globals = { window, document, IS_REACT_ACT_ENVIRONMENT: true };
  const original = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, globals);
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
    for (const key of Object.keys(globals)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  const calls = [];
  const first = Promise.withResolvers();
  async function loadMissing(ids) {
    calls.push(ids);
    if (calls.length === 1) await first.promise;
  }
  let client = {};
  const complete = runId => ({ status: "complete", runId });
  const tasks = new Map([
    ["loaded", complete("a")], ["new", complete("b")], ["deleted", complete("c")],
    ["working", { status: "processing", runId: "d" }],
  ]);
  function Pane({ loading }) {
    usePendingMapPhotos(client, new Map(tasks), [{ _id: "loaded" }], loading, loadMissing);
    return null;
  }
  const render = (loading = false) => act(async () =>
    root.render(createElement(StrictMode, null, createElement(Pane, { loading }))));
  await render(true);
  assert.deepEqual(calls, []);
  await render();
  await render();
  assert.deepEqual(calls, [["new", "deleted"]]);
  tasks.set("new", complete("newer"));
  tasks.set("working", complete("d"));
  await render();
  assert.deepEqual(calls[1], ["new", "working"]);
  await act(async () => first.reject(Error("offline")));
  await render();
  await render();
  assert.deepEqual(calls.slice(2), [["deleted"]]);
  client = {};
  await render();
  assert.deepEqual(calls[3], ["new", "deleted", "working"]);
});
