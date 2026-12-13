import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { spaceRouteMarkers } from "./routeMarkers.ts";

const { window } = new JSDOM("<main><div></div><aside class='photo-map-experiment__controls'></aside></main>");
globalThis.window = window;
globalThis.document = window.document;
globalThis.Element = window.Element;
const { default: L } = await import("leaflet");
after(() => {
  window.close();
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.Element;
});

function fixture(t, points, pin = false) {
  const container = document.querySelector("main > div");
  Object.defineProperties(container, { clientWidth: { value: 364 }, clientHeight: { value: 280 } });
  Object.defineProperties(container.nextElementSibling, {
    offsetLeft: { value: 308 }, offsetTop: { value: 8 }, offsetHeight: { value: 180 },
  });
  const map = L.map(container, { center: [28, 121], zoom: 11, trackResize: false, zoomAnimation: false });
  const positions = points.map(p => map.containerPointToLatLng(p));
  const markers = positions.map(pos => L.marker(pos, { icon: L.divIcon() }).addTo(map));
  const release = spaceRouteMarkers(map, markers, pin);
  t.after(() => { release(); map.remove(); });
  const labels = markers.map(m => m.getElement());
  const centers = () => markers.map((marker, i) => {
    assert.ok(marker.getLatLng().equals(positions[i]));
    const [dx, dy] = (labels[i].style.translate || "0 0").split(" ").map(parseFloat);
    return map.latLngToContainerPoint(marker.getLatLng()).add([dx, dy - (pin ? 17 : 0)]);
  });
  return { map, labels, centers };
}

test("loop endpoints separate at overview zoom and return to their original GPS points on zoom", t => {
  const { map, labels, centers } = fixture(t, [[181, 141], [183, 139], [255, 90]]);
  const [a, b] = centers();
  assert.ok(a.distanceTo(b) >= 44);
  assert.equal(labels[2].style.translate, "");
  map.setZoom(16);
  assert.ok(centers()[0].distanceTo(centers()[1]) > 50);
  for (const el of labels) assert.equal(el.style.translate, "");
  map.setZoom(11);
  assert.ok(centers()[0].distanceTo(centers()[1]) >= 44);
});

test("the expanded route story keeps both endpoint pins away from the zoom controls and attribution", t => {
  const { centers } = fixture(t, [[359, 3], [360, 6], [35, 277]], true);
  const points = centers();
  assert.ok(points[0].distanceTo(points[1]) >= 52);
  for (const { x, y } of points) {
    assert.ok(x >= 26 && x + 26 <= 308);
    assert.ok(y >= 26 && y + 26 <= 280 - 24);
  }
});

test("nearby MacLehose stations do not displace their isolated neighbours", t => {
  const { centers, labels } = fixture(t, [[218, 175], [213, 116], [219, 92], [215, 73], [170, 63], [132, 65]]);
  const points = centers();
  for (const [i, p] of points.entries()) {
    for (const q of points.slice(i + 1)) assert.ok(p.distanceTo(q) >= 36);
  }
  for (const i of [0, 4, 5]) assert.equal(labels[i].style.translate, "");
});
