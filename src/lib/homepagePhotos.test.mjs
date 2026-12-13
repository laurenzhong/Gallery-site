import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { watchHomepagePhoto } from "./homepagePhotos.ts";

// Drive the two intersections and the network separately. Completing a
// download must be enough to make progress without a synthetic scroll.
function gallery(t) {
  const { window } = new JSDOM('<img class="hero-image"><section id="photography"></section>', { pretendToBeVisual: true });
  const root = window.document.querySelector("#photography");
  const observers = new Map();
  window.IntersectionObserver = class {
    constructor(callback, options) {
      observers.set(options.root === root ? "column" : "visible", callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const connection = new window.EventTarget();
  const started = [];
  const cleanup = [];
  let frame;
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  window.setTimeout = setTimeout;
  window.clearTimeout = clearTimeout;
  const globals = {
    window, document: window.document, innerHeight: 800, innerWidth: 390,
    navigator: { onLine: true, connection }, IntersectionObserver: window.IntersectionObserver,
    requestAnimationFrame(callback) { frame = callback; return 1; },
  };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  function flush(elapsed = 0) {
    now += elapsed;
    t.mock.timers.tick(elapsed);
    const callback = frame;
    frame = undefined;
    callback?.();
  }
  t.after(() => {
    cleanup.forEach(stop => stop());
    flush();
    window.close();
    for (const name of Object.keys(globals)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else delete globalThis[name];
    }
  });
  function photo(top, { rail = false, clipped = false, ...options } = {}) {
    const image = window.document.createElement("img");
    root.append(image);
    image.getBoundingClientRect = () => ({ top, bottom: top + 100 });
    cleanup.push(watchHomepagePhoto(image, rail, () => started.push(image), options));
    observers.get("column")?.([{ target: image, isIntersecting: !clipped }]);
    return image;
  }
  function visible(target) {
    observers.get("visible")([{ target, isIntersecting: true }]);
  }
  return { photo, visible, started, flush, connection, emit: (target, type) => target.dispatchEvent(new window.Event(type)) };
}

test("ordinary connections prefetch two or three screens in order, one request at a time", t => {
  const { photo, visible, started, flush, emit, connection } = gallery(t);
  connection.downlink = 5;
  const first = photo(200);
  visible(first);
  const second = photo(1200);
  const next = photo(810);
  next.setAttribute("data-exhibition-cover", "");
  const further = photo(2399);
  const thirdScreen = photo(2400);
  photo(3200);
  flush(600);
  assert.deepEqual(started, [first]);
  emit(first, "load");
  flush();
  assert.equal(started[1], next);
  assert.equal(next.fetchPriority, "low");
  emit(next, "error");
  flush();
  assert.deepEqual(started, [first, next, second]);
  emit(second, "load");
  flush();
  assert.equal(started[3], further);
  emit(further, "load");
  flush();
  assert.equal(started.length, 4);
  connection.downlink = 7;
  emit(connection, "change");
  flush(450);
  assert.equal(started[4], thirdScreen);
  emit(thirdScreen, "load");
  flush();
  assert.equal(started.length, 5);
});

test("fast connections continue down the page without warming horizontally clipped slides", t => {
  const { photo, started, flush, emit, connection } = gallery(t);
  connection.downlink = 10;
  photo(850, { clipped: true });
  const row = Array.from({ length: 12 }, (_, i) => photo(900 + i * 800));
  flush(600);
  for (const [index, image] of row.entries()) {
    assert.equal(started.length, index + 1);
    assert.equal(started[index], image);
    assert.equal(image.fetchPriority, "low");
    emit(image, "load");
    flush();
    flush(450);
  }
  assert.equal(started.length, row.length);
});

test("two fast main images extend the range, then a network change pulls it back", t => {
  const { photo, started, flush, emit, connection } = gallery(t);
  const near = [photo(900), photo(1200, { rail: true }), photo(2000)];
  const distant = photo(5000);
  photo(6000);
  flush(600);
  for (const image of near) {
    flush(160);
    emit(image, "load");
    flush();
  }
  flush(449);
  assert.equal(started.length, 3);
  flush(1);
  assert.equal(started[3], distant);
  connection.downlink = 4;
  emit(connection, "change");
  emit(distant, "load");
  flush(1000);
  assert.equal(started.length, 4);
});

test("interaction yields both visible slots and defers further idle work until input stops", t => {
  const { photo, visible, started, flush, emit } = gallery(t);
  const idle = photo(900);
  const first = photo(1200);
  const second = photo(1600);
  const next = photo(2000);
  flush(600);
  emit(window, "pointerdown");
  visible(first);
  visible(second);
  flush();
  assert.equal(first.fetchPriority, "high");
  assert.equal(second.fetchPriority, "high");
  for (const image of [first, second, idle]) emit(image, "load");
  flush(800);
  assert.equal(started.length, 3);
  emit(window, "pointerup");
  flush();
  flush(300);
  emit(window, "keydown");
  flush(150);
  assert.equal(started.length, 3);
  flush(300);
  assert.equal(started[3], next);
});

test("3g admits just one idle photo per stop, even when that photo is cached", t => {
  const { photo, started, flush, emit, connection } = gallery(t);
  connection.effectiveType = "3g";
  const first = photo(900);
  const next = photo(1000);
  photo(1200);
  flush(600);
  emit(first, "load");
  flush();
  assert.equal(started.length, 1);
  emit(window, "scroll");
  flush(160);
  flush(289);
  assert.equal(started.length, 1);
  flush(1);
  assert.equal(started.at(-1), next);
  emit(next, "load");
  flush();
  assert.equal(started.length, 2);
});

test("save data and very slow links block idle requests without blocking visible photos", t => {
  const { photo, visible, started, flush, connection, emit } = gallery(t);
  const item = photo(100);
  visible(item);
  photo(900);
  connection.saveData = true;
  flush(600);
  assert.deepEqual(started, [item]);
  emit(item, "load");
  flush();
  assert.equal(started.length, 1);
  connection.saveData = false;
  connection.effectiveType = "2g";
  emit(connection, "change");
  flush();
  assert.equal(started.length, 1);
  connection.effectiveType = "4g";
  connection.downlink = 0;
  emit(connection, "change");
  flush();
  assert.equal(started.length, 1);
  connection.downlink = 5;
  emit(connection, "change");
  flush();
  assert.equal(started.length, 2);
});

test("a slow transfer on a limited connection stops the burst until bandwidth improves", t => {
  const { photo, started, flush, connection, emit } = gallery(t);
  const nearest = photo(900);
  const further = photo(1300);
  connection.downlink = 1.5;
  flush(600);
  assert.equal(started[0], nearest);
  flush(800);
  emit(nearest, "load");
  flush();
  assert.equal(started.length, 1);
  connection.downlink = 5;
  emit(connection, "change");
  flush();
  assert.equal(started[1], further);
});

test("a fast first transfer can override a fresh browser's low downlink estimate", t => {
  const { photo, started, flush, connection, emit } = gallery(t);
  const first = photo(900);
  const second = photo(1100);
  connection.effectiveType = "4g";
  connection.downlink = 1.5;
  flush(600);
  flush(180);
  emit(first, "load");
  flush();
  assert.equal(started[1], second);
});

test("without network estimates, a long transfer stops further idle work", t => {
  const { photo, started, flush, emit } = gallery(t);
  delete navigator.connection;
  const first = photo(900);
  photo(1100);
  flush(600);
  flush(1300);
  emit(first, "load");
  flush();
  assert.equal(started.length, 1);
});

test("the out-of-queue hero and a hidden tab both pause idle work", t => {
  const { photo, started, flush, emit } = gallery(t);
  const cover = document.querySelector(".hero-image");
  Object.defineProperty(cover, "complete", { value: false, writable: true });
  const next = photo(900);
  flush(600);
  assert.equal(started.length, 0);
  Object.defineProperty(document, "hidden", { value: true, writable: true });
  cover.complete = true;
  emit(cover, "load");
  flush();
  assert.equal(started.length, 0);
  document.hidden = false;
  emit(document, "visibilitychange");
  flush();
  assert.equal(started[0], next);
});

test("the static document handles visible images without spending the interactive idle budget", t => {
  const { photo, visible, started, flush, emit } = gallery(t);
  const first = photo(100, { prefetch: false });
  photo(900, { prefetch: false });
  visible(first);
  flush(600);
  emit(first, "load");
  flush();
  assert.deepEqual(started, [first]);
});
