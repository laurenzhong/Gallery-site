import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Patch } from "@sanity/client";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { useMapSuggestions } from "./useMapSuggestions.ts";

const prefix = "drafts.ai-map-";
const suggestion = { latitude: 35, longitude: 135, confidence: "medium" };
const job = (photoId, fields = {}) => ({
  _id: prefix + photoId, _rev: randomUUID(), _updatedAt: new Date().toISOString(),
  runId: randomUUID(), photoId, assetId: "asset-" + photoId, status: "complete", suggestion, ...fields,
});

async function fixture(t, live = true) {
  const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
  const { document } = window;
  const restore = [];
  for (const [key, value] of Object.entries({ window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    restore.push(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const state = { jobs: new Map(), requests: new Map(), posts: [], reads: 0, window };
  const tick = t.mock.method(window, "setInterval", fn => { state.poll = fn; return 42; });
  const clear = t.mock.method(window, "clearInterval", () => {});
  const confirm = t.mock.method(window, "confirm", () => true);
  const client = {
    async fetch(query, params, options) {
      if (params.photoId) return [{ _id: params.photoId, assetId: "asset-" + params.photoId, aiEnabled: true }];
      if (params.id) return state.jobs.get(params.id);
      state.reads++;
      state.signal = options.signal;
      const snapshot = [...state.jobs.values()].filter(row => !["accepted", "dismissed"].includes(row.status));
      if (state.hold) await state.hold.promise;
      return snapshot;
    },
    async create(doc) { state.jobs.set(doc._id, job(doc.photoId, doc)); },
    patch(id) { return new Patch(id, {}, client); },
    async mutate({ patch }) {
      const old = state.jobs.get(patch.id);
      if (old?._rev !== patch.ifRevisionID) throw Error("conflict");
      const next = { ...old, _rev: randomUUID(), ...patch.set };
      for (const key of patch.unset) delete next[key];
      state.jobs.set(patch.id, next);
    },
  };
  if (live) client.listen = (query, params, options) => ({
    subscribe(observer) {
      state.listener = { query, options, observer };
      return { unsubscribe() { state.unsubscribed = true; } };
    },
  });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    if (options.method === "HEAD") return new Response(null, { status: 204 });
    const { id } = JSON.parse(options.body);
    const { photoId } = state.jobs.get(id);
    state.posts.push(photoId);
    const pending = Promise.withResolvers();
    state.requests.set(photoId, pending);
    return pending.promise;
  });
  state.finish = photoId => {
    const id = prefix + photoId;
    state.jobs.set(id, { ...state.jobs.get(id), _rev: randomUUID(), status: "complete", suggestion });
    state.requests.get(photoId).resolve(Response.json({ status: "complete" }));
    state.requests.delete(photoId);
  };
  state.emit = result => {
    state.jobs.set(result._id, result);
    state.listener.observer.next({ type: "mutation", documentId: result._id, result, transition: "update" });
  };
  state.start = ids => {
    state.completion = state.ui.generate(ids, false);
    void state.ui.generate(ids, false);
    assert.equal(confirm.mock.callCount(), 1);
  };
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  function Pane() {
    state.ui = useMapSuggestions(client);
    return null;
  }
  state.unmount = async () => {
    if (state.closed) return;
    state.closed = true;
    await act(async () => root.unmount());
    assert.equal(clear.mock.callCount(), tick.mock.callCount());
    if (live) assert.ok(state.unsubscribed);
  };
  t.after(async () => {
    await state.unmount();
    window.close();
    restore.forEach(fn => fn());
  });
  await act(async () => root.render(createElement(Pane)));
  return state;
}

test("the faster worker publishes each point and starts the next photo before its peer finishes", async t => {
  const state = await fixture(t, false);
  await act(async () => state.start(["slow", "fast", "fast", "third", "fourth"]));
  assert.deepEqual(state.posts, ["slow", "fast"]);
  await act(async () => state.finish("fast"));
  assert.deepEqual(state.posts, ["slow", "fast", "third"]);
  assert.deepEqual(state.ui.tasks.get("fast").suggestion, suggestion);
  assert.match(state.ui.progress, /1 \/ 4/);
  await act(async () => state.finish("third"));
  assert.deepEqual([...state.requests.keys()], ["slow", "fourth"]);
  assert.equal(state.ui.tasks.size, 2);
  await act(async () => { state.finish("fourth"); state.finish("slow"); await state.completion; });
  assert.equal(state.ui.tasks.size, 4);
  assert.equal(state.reads, 1);
  assert.equal(state.ui.progress, "");
  assert.match(state.ui.note, /勾选多张/);
});

test("stop finishes only active jobs and a stale list cannot erase direct results", async t => {
  const state = await fixture(t);
  state.hold = Promise.withResolvers();
  const reload = state.ui.reload();
  await act(async () => { state.start(["a", "b", "c"]); state.ui.stop(); });
  await act(async () => { state.finish("a"); state.finish("b"); await state.completion; });
  await act(async () => { state.hold.resolve(); await reload; });
  assert.deepEqual(state.posts, ["a", "b"]);
  assert.equal(state.ui.tasks.size, 2);
  assert.match(state.ui.note, /已停止/);
});

test("live imports work from an empty queue and a healthy stream avoids repeated polling", async t => {
  const state = await fixture(t);
  const { observer, options, query } = state.listener;
  assert.match(query, /photoLocationRequest/);
  assert.match(query, /drafts\.\*\*/);
  assert.equal(options.includeAllVersions, true);
  await act(async () => observer.next({ type: "welcome" }));
  const reads = state.reads;
  const imported = job("new");
  await act(async () => state.emit(imported));
  const previous = state.ui.tasks;
  await act(async () => {
    state.poll();
    state.emit(imported);
    state.emit({ ...imported, _rev: "late", status: "processing" });
  });
  assert.equal(state.ui.tasks, previous);
  assert.equal(state.ui.tasks.get("new")._rev, imported._rev);
  assert.equal(state.reads, reads);
  await act(async () => observer.next({ type: "mutation", documentId: imported._id, transition: "disappear" }));
  assert.equal(state.ui.tasks.size, 0);
  assert.equal(state.posts.length, 0);
});

test("stale list reads and delayed completions cannot undo dismissal or acceptance", async t => {
  const state = await fixture(t);
  const a = job("a"), b = job("b");
  await act(async () => { state.emit(a); state.emit(b); });
  state.hold = Promise.withResolvers();
  const reload = state.ui.reload();
  await act(async () => {
    await state.ui.dismiss(a);
    state.emit({ ...b, _rev: randomUUID(), status: "accepted" });
    state.hold.resolve();
    await reload;
    state.emit(a);
    state.emit(b);
  });
  assert.equal(state.ui.tasks.size, 0);
  const fresh = job("a");
  await act(async () => { state.emit(fresh); state.emit(a); });
  assert.equal(state.ui.tasks.get("a").runId, fresh.runId);
});

test("a decision on a live result before POST returns does not requeue it or report an error", async t => {
  const state = await fixture(t);
  await act(async () => state.start(["a", "b"]));
  await act(async () => {
    for (const id of ["a", "b"]) {
      state.emit({ ...state.jobs.get(prefix + id), _rev: randomUUID(), status: "complete", suggestion });
    }
  });
  assert.equal(state.ui.tasks.size, 2);
  await act(async () => {
    await state.ui.dismiss(state.ui.tasks.get("a"));
    state.emit({ ...state.ui.tasks.get("b"), _rev: randomUUID(), status: "accepted" });
    for (const request of state.requests.values()) request.resolve(Response.json({ status: "complete" }));
    await state.completion;
  });
  assert.equal(state.ui.tasks.size, 0);
  assert.match(state.ui.note, /失败 0/);
  assert.deepEqual(state.posts, ["a", "b"]);
});

test("polling catches up across disconnect, inactive tab and reconnect without re-dispatching", async t => {
  const state = await fixture(t);
  const { observer } = state.listener;
  await act(async () => observer.next({ type: "welcome" }));
  observer.next({ type: "reconnect" });
  state.jobs.set(prefix + "a", job("a"));
  await act(async () => state.poll());
  assert.ok(state.ui.tasks.has("a"));
  state.jobs.clear();
  await act(async () => observer.next({ type: "welcome" }));
  assert.equal(state.ui.tasks.size, 0);
  observer.error(Error("offline"));
  Object.defineProperty(state.window.document, "hidden", { value: true, configurable: true });
  state.jobs.set(prefix + "b", job("b"));
  await act(async () => state.poll());
  assert.equal(state.ui.tasks.size, 0);
  Object.defineProperty(state.window.document, "hidden", { value: false });
  await act(async () => { state.window.document.dispatchEvent(new state.window.Event("visibilitychange")); });
  assert.ok(state.ui.tasks.has("b"));
  assert.equal(state.posts.length, 0);
});

test("unmount aborts list reads, closes the stream and stops scheduling further tasks", async t => {
  const state = await fixture(t);
  await act(async () => state.start(["a", "b", "c"]));
  state.hold = Promise.withResolvers();
  const reload = state.ui.reload();
  await state.unmount();
  assert.ok(state.signal.aborted);
  state.hold.resolve();
  state.finish("a");
  state.finish("b");
  await Promise.all([reload, state.completion]);
  assert.deepEqual(state.posts, ["a", "b"]);
});
