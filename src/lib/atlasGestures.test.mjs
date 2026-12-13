import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { enableAtlasGestures } from "./atlasGestures.ts";

const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
globalThis.window = window;
globalThis.document = window.document;
const { default: L } = await import("leaflet");
after(() => {
  window.close();
  delete globalThis.document;
  delete globalThis.window;
});

function fixture(t) {
  const root = document.createElement("div");
  document.body.append(root);
  Object.defineProperties(root, { clientWidth: { value: 480 }, clientHeight: { value: 480 } });
  root.style.touchAction = "auto";
  const map = L.map(root, {
    center: [22.42, 114.18], zoom: 5, wheelDebounceTime: 0,
    trackResize: false, zoomAnimation: false, fadeAnimation: false,
  });
  const hints = [];
  const cleanup = enableAtlasGestures(map, hint => hints.push(hint));
  t.after(() => { cleanup(); map.remove(); root.remove(); });
  return { root, map, hints, cleanup };
}

test("ordinary wheels scroll the page and modified wheels zoom the map", async t => {
  const { root, map, hints, cleanup } = fixture(t);
  const wheel = async (modifier = {}) => {
    const event = new window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -50, ...modifier });
    root.dispatchEvent(event);
    await new Promise(resolve => setTimeout(resolve, 10));
    return event.defaultPrevented;
  };
  assert.equal(await wheel(), false);
  assert.equal(await wheel(), false);
  assert.equal(map.getZoom(), 5);
  assert.deepEqual(hints, ["wheel"]);
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const before = map.getZoom();
    assert.equal(await wheel(modifier), true);
    assert.ok(map.getZoom() > before);
  }
  assert.deepEqual(hints, ["wheel", null]);
  cleanup();
  assert.equal(await wheel(), true);
});

test("single touches leave scrolling alone and pairs pan and zoom with Leaflet", t => {
  const { root, map, hints, cleanup } = fixture(t);
  const touch = (type, ...touches) => root.dispatchEvent(Object.assign(
    new window.Event(type, { bubbles: true, cancelable: true }), { touches },
  ));
  const at = (clientX, clientY) => ({ clientX, clientY });
  const center = map.getCenter();
  assert.equal(root.style.touchAction, "pan-y");
  assert.ok(touch("touchstart", at(120, 140)));
  assert.ok(touch("touchmove", at(121, 142)));
  assert.deepEqual(hints, []);
  assert.ok(touch("touchmove", at(120, 200)));
  touch("touchend");
  assert.ok(map.getCenter().equals(center));
  assert.ok(map.dragging.enabled());
  assert.deepEqual(hints, ["touch"]);

  touch("touchstart", at(100, 200), at(300, 200));
  touch("touchmove", at(140, 260), at(340, 260));
  touch("touchend");
  assert.equal(map.getZoom(), 5);
  assert.ok(!map.getCenter().equals(center));
  assert.deepEqual(hints, ["touch", null]);
  touch("touchstart", at(140, 200), at(260, 200));
  touch("touchmove", at(70, 200), at(330, 200));
  touch("touchend");
  assert.ok(map.getZoom() > 5);

  touch("touchstart", at(140, 200));
  cleanup();
  assert.ok(map.dragging.enabled());
  assert.equal(root.style.touchAction, "auto");
});
