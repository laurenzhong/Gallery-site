import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";

// Exercise Leaflet's real tile lifecycle, without fetching any map tiles.
const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
globalThis.window = window;
globalThis.document = window.document;
const { default: L } = await import("leaflet");
const { addMapBasemap } = await import("./mapBasemap.ts");
after(() => {
  window.close();
  delete globalThis.document;
  delete globalThis.window;
});

function fixture(t, interactiveAtlas) {
  const root = document.createElement("div");
  document.body.append(root);
  Object.defineProperties(root, { clientWidth: { value: 860 }, clientHeight: { value: 634 } });
  const map = L.map(root, {
    center: [25.4, 117.7], zoom: 5, maxZoom: 16, trackResize: false,
    zoomAnimation: false, fadeAnimation: false,
  });
  t.after(() => { map.remove(); root.remove(); });
  const enable = addMapBasemap(map, { interactiveAtlas, deferDetail: interactiveAtlas });
  const tiles = () => Array.from(root.querySelectorAll("img.leaflet-tile"));
  const loaded = () => tiles().filter(tile => tile.classList.contains("leaflet-tile-loaded"));
  function paint() {
    for (const tile of tiles().filter(image => !image.complete)) {
      Object.defineProperty(tile, "complete", { value: true });
      tile.dispatchEvent(new window.Event("load"));
    }
  }
  return { root, map, enable, tiles, loaded, paint };
}

test("atlas retains overlapping tiles until the new zoom has painted", t => {
  const { root, map, enable, tiles, paint, loaded } = fixture(t, true);
  assert.ok(tiles().length && tiles().every(tile => tile.closest(".atlas-context-layer")));
  enable();
  paint();
  map.setView([22.47, 114.06], 9, { animate: false });
  const retained = loaded();
  assert.ok(retained.length && retained.every(tile => Number(tile.style.opacity) < 1));
  paint();
  assert.ok(retained.every(tile => !tile.isConnected));
  map.setView([28.23, 121.54], 13, { animate: false });
  assert.equal(loaded().length, 0);
  assert.ok(root.querySelector(".atlas-paper div.leaflet-tile"));
  assert.match(root.querySelector(".leaflet-control-attribution").textContent, /OpenStreetMap/);
});

test("other Leaflet views retain their default reset behavior", t => {
  const { root, map, paint, loaded } = fixture(t, false);
  assert.equal(root.querySelector(".atlas-paper"), null);
  paint();
  assert.ok(loaded().length);
  map.setView([22.47, 114.06], 9, { animate: false });
  assert.equal(loaded().length, 0);
});
