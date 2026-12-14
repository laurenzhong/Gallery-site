import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { MACLEHOSE_TRAIL_SECTION_2_BREAKPOINTS as stops, MACLEHOSE_TRAIL_SECTION_2_TRACK as track } from "../../data/maclehoseTrailSection2.ts";
import { extent, placeStops, project, trailView } from "./readerMapLayout.ts";
import { areaPhotos, captureTime, fieldArea, fieldHref, illustrations, photoKey, stationPhotos } from "./locations.ts";
import { migratedStoryUrl, routeStoryHref, trailId } from "../../lib/routeStoryLinks.ts";
import { atlasDefaults } from "../../lib/atlasSettings.ts";
import { readerBackTarget, readerPhotoReturn, replaceReadingPosition } from "./readerHistory.ts";
import { readingIndex } from "./readingPosition.ts";
import { km, routeDistances, total } from "./routeProfile.ts";
import profile from "./profile.json" with { type: "json" };
import frames from "../explore/frames.json" with { type: "json" };

test("old route links and the map open the same chapter, preserving other routes and regional links", () => {
  const origin = "https://gallery.test";
  for (const [index, station] of atlasDefaults.stations.entries()) {
    const old = new URL(`/map/route/?route=maclehose-section-2&stop=${station.id}&lang=zh#read`, origin);
    assert.equal(routeStoryHref(trailId, station.id), `/field-notes?stop=${index}`);
    assert.equal(migratedStoryUrl(old).href, `${origin}/field-notes?stop=${index}&lang=zh#read`);
  }
  assert.equal(routeStoryHref(trailId), "/field-notes");
  assert.equal(routeStoryHref(trailId, "missing"), "/field-notes");
  assert.equal(routeStoryHref("another", "north"), "/map/route?route=another&stop=north");
  for (const path of ["/map/route?route=another", "/map/route", "/field-notes?area=saiKung", "/map?mode=routes"]) {
    assert.equal(migratedStoryUrl(new URL(path, origin)), undefined);
  }
});

test("chapter photos use the public cover first and deduplicate references from both editors", () => {
  const a = { id: "one" }, b = { id: "two" };
  const photos = new Map([["a", a], ["b", b]]);
  assert.deepEqual(stationPhotos({ photo: "b", extraPhotos: ["a", "gone", "b", "a"] }, photos), [b, a]);
  assert.deepEqual(stationPhotos({ photo: "gone", extraPhotos: ["a"] }, photos), [a]);
  assert.deepEqual(stationPhotos({}, photos), []);
});

test("a tall photograph keeps its chapter until the next heading reaches the reading area", () => {
  const anchors = [260, 830, 1358, 2172, 2742, 3337];
  for (const height of [289, 429, 610, 876]) {
    assert.equal(readingIndex(anchors, 0, height), 0);
    assert.equal(readingIndex(anchors, 1358 + 425, height), 2);
    assert.equal(readingIndex(anchors, 2172 - 70, height), 3);
    assert.equal(readingIndex(anchors, 3600, height), 5);
    for (const [index, top] of anchors.entries()) assert.equal(readingIndex(anchors, top, height), index);
  }
});

test("the elevation profile stays aligned with the 741 public GPX points and six stations", () => {
  assert.equal(track.length, 741);
  assert.equal(profile.distanceM.length, track.length);
  assert.equal(profile.elevationM.length, track.length);
  assert.equal(illustrations.length, 6);
  assert.ok(profile.distanceM.every((m, i, all) => i === 0 ? m === 0 : m >= all[i - 1]));
  assert.deepEqual([0, 262, 408, 453, 613, 740].map(i => [
    (profile.distanceM[i] / 1000).toFixed(2), Math.round(profile.elevationM[i]),
  ]), [["0.00", 107], ["5.65", 6], ["7.71", 10], ["8.78", 13], ["11.66", 9], ["14.01", 155]]);
});

test("phone follow shows distinct nearby turns and overview fits all six stops clear of the controls", () => {
  const path = track.map(project);
  const bounds = extent(path);
  const stations = stops.map(i => path[i]);
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const [width, height] of [[284, 165], [339, 173], [354, 219], [394, 242], [245, 255], [319, 265]]) {
    const view = trailView(width, height, bounds);
    const scale = 256 * 2 ** view.overview;
    assert.ok(view.first > view.overview && view.follow >= view.first);
    assert.ok(gap(stations[2], stations[3]) * 256 * 2 ** view.follow > 48);
    assert.ok(bounds.height * scale >= height * 0.6);
    const points = stations.map(p => ({
      x: (p.x - bounds.x) * scale + width / 2 - view.shift,
      y: (p.y - bounds.y) * scale + (height - 20) / 2,
    }));
    const obstacles = [
      { left: width - 52, top: 6, right: width - 6, bottom: 140 },
      { left: width - 160, top: height - 19, right: width, bottom: height },
    ];
    const offsets = placeStops(points, width, height, obstacles);
    const labels = points.map((point, i) => {
      assert.ok(offsets[i], `missing stop ${i + 1} at ${width} × ${height}`);
      return { x: point.x + offsets[i].x, y: point.y + offsets[i].y };
    });
    for (const [i, { x, y }] of labels.entries()) {
      assert.ok(x >= 21 && x <= width - 21 && y >= 21 && y <= height - 21);
      assert.ok(obstacles.every(r => x + 21 <= r.left || x - 21 >= r.right || y + 21 <= r.top || y - 21 >= r.bottom));
      assert.ok(labels.slice(i + 1).every(other => gap({ x, y }, other) >= 42));
    }
  }
});

test("travelled and remaining kilometres always add up to the displayed route length", () => {
  for (const m of [-1, 0, NaN]) assert.deepEqual(routeDistances(m), { travelled: "0.00", remaining: "14.01" });
  for (const m of [total, total + 1]) assert.deepEqual(routeDistances(m), { travelled: "14.01", remaining: "0.00" });
  const hundredths = km => Number(km.replace(".", ""));
  for (const m of [...profile.distanceM, 4.9, 5, 5.1, total / 2]) {
    const { travelled, remaining } = routeDistances(m);
    assert.equal(travelled, km(m));
    assert.match(remaining, /^\d+\.\d{2}$/);
    assert.equal(hundredths(travelled) + hundredths(remaining), hundredths(km(total)));
  }
});

test("a private, approximate or missing location never creates an exact-photo link", () => {
  const hash = illustrations[0];
  const photo = { id: "document", src: `/gallery-media/${hash}-6048x4032.jpg`, latitude: 22.37, longitude: 114.37 };
  assert.equal(photoKey(photo), hash);
  assert.equal(fieldHref(photo), `/field-notes?photo=${hash}`);
  for (const overrides of [{ coordinateVisibility: "private" }, { coordinateVisibility: "approximate" },
    { latitude: null }, { longitude: undefined }, { latitude: "22.37" }, { longitude: NaN }]) {
    assert.equal(fieldArea({ ...photo, ...overrides }), undefined);
    assert.equal(fieldHref({ ...photo, ...overrides }), undefined);
  }
  assert.equal(fieldArea({ ...photo, latitude: 22.51, longitude: 113.94 }), "shenzhen");
  assert.equal(fieldArea({ ...photo, latitude: 38.9, longitude: 116.4 }), undefined);
});

test("a legacy image can use its archive time without acquiring any location", t => {
  const hash = illustrations[0];
  globalThis.__ATLAS_FALLBACK_DATES__ = { [hash]: frames.find(frame => frame.hash === hash).at };
  t.after(() => { delete globalThis.__ATLAS_FALLBACK_DATES__; });
  const old = { id: "old", src: `/gallery-media/${hash}-6048x4032.jpg` };
  assert.equal(fieldArea(old), undefined);
  assert.equal(captureTime(old), "2026-09-29T13:05:14");
  assert.equal(captureTime({ ...old, capturedAt: "2026-10-02T17:25" }), "2026-10-02T17:25");
  const located = { ...old, latitude: 22.37, longitude: 114.37 };
  const first = { ...located, id: "first", hash: "first", capturedAt: "2026-09-29T12:00:00" };
  const last = { ...located, id: "last", hash: "last", capturedAt: "2026-09-29T14:00:00" };
  assert.deepEqual(areaPhotos([last, located, first], "saiKung").map(photoKey), ["first", hash, "last"]);
});

test("regional map and reader share one chronological list of public images", () => {
  const a = { id: "a", hash: "one", latitude: 22.51, longitude: 113.94, capturedAt: "2026-10-02T17:25" };
  const b = { ...a, id: "b", hash: "two", capturedAt: "2026-10-02T17:24" };
  const photos = [a, b, { ...a, id: "other" }, { ...a, hash: "hidden", coordinateVisibility: "private" },
    { ...a, hash: "unknown", capturedAt: undefined }, { ...a, hash: "elsewhere", latitude: 30.1, longitude: 120.0 }];
  assert.deepEqual(areaPhotos(photos, "shenzhen").map(photoKey), ["two", "one", "unknown"]);
});

function readerWindow(t, referrer) {
  const { window } = new JSDOM("", { url: "https://gallery.test/field-notes", referrer });
  globalThis.window = window;
  t.after(() => { window.close(); delete globalThis.window; });
  return window;
}

test("return labels distinguish the original map from a linked regional photo in this tab", t => {
  for (const [source, expected] of [
    ["https://gallery.test/map?mode=routes", "map"],
    ["https://gallery.test/map/", "map"],
    ["https://gallery.test/field-notes?area=saiKung&photo=frame", "photo"],
    ["https://gallery.test/field-notes/?photo=frame", "photo"],
    ["https://gallery.test/field-notes?stop=2", undefined],
    ["https://gallery.test/map/route", undefined],
    ["https://other.test/map", undefined],
    ["https://other.test/field-notes?photo=frame", undefined],
    [undefined, undefined],
  ]) {
    const { history } = readerWindow(t, source);
    assert.equal(readerBackTarget(), undefined);
    history.pushState(null, "", "/field-notes");
    assert.equal(readerBackTarget(), expected);
  }
});

test("closing a print preserves the reading offset until the viewer moves to another chapter", t => {
  const { history } = readerWindow(t);
  const shared = { id: "shared" }, alternate = { id: "extra" }, last = { id: "last", legacyId: "alias" };
  const entries = [{ photos: [shared] }, { photos: [shared, alternate] }, { photos: [last] }];
  history.replaceState(null, "", "/field-notes?stop=0");
  // The scroll may have reached the next card before its address was saved.
  assert.deepEqual(readerPhotoReturn(entries, "shared", 1), { index: 1, photo: shared, keepPosition: true });
  assert.deepEqual(readerPhotoReturn(entries, "extra", 1), { index: 1, photo: alternate, keepPosition: true });
  assert.deepEqual(readerPhotoReturn(entries, "alias", 1), { index: 2, photo: last, keepPosition: false });
  assert.equal(readerPhotoReturn(entries, "missing", 1), undefined);
  history.replaceState(null, "", "/field-notes?stop=1");
  // A reload inside the viewer leaves only the previous public address.
  assert.deepEqual(readerPhotoReturn(entries, "shared"), { index: 1, photo: shared, keepPosition: false });
});

test("reader shares the current selection in place and leaves lightbox history alone", t => {
  const { history, location, document } = readerWindow(t);
  history.pushState({ original: true }, "", "/field-notes?lang=zh#reader");
  const photo = { hash: "frame", latitude: 22.51, longitude: 113.94 };
  replaceReadingPosition({ stop: 0 });
  assert.equal(location.search, "?lang=zh&stop=0");
  replaceReadingPosition({ photo });
  assert.equal(location.search, "?lang=zh&area=shenzhen&photo=frame");
  replaceReadingPosition({ area: "shitan" });
  replaceReadingPosition({ photo: { ...photo, coordinateVisibility: "private" } });
  assert.equal(location.search, "?lang=zh&area=shitan");
  assert.equal(location.hash, "#reader");
  assert.equal(history.length, 2);
  assert.deepEqual(history.state, { original: true });

  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.setAttribute("open", "");
  replaceReadingPosition({ stop: 2 });
  assert.equal(location.search, "?lang=zh&area=shitan");
  dialog.remove();
  history.pushState({ galleryLightbox: true }, "", "/photos/frame");
  replaceReadingPosition({ photo });
  assert.equal(location.pathname + location.search, "/photos/frame");
  assert.deepEqual(history.state, { galleryLightbox: true });
});
