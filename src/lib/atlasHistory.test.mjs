import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { readAtlasEntry, saveAtlasEntry } from "./atlasHistory.ts";

function visit(t, path) {
  const { window } = new JSDOM("", { url: "https://gallery.test" + path });
  globalThis.history = window.history;
  globalThis.location = window.location;
  t.after(() => {
    window.close();
    delete globalThis.history;
    delete globalThis.location;
  });
}

const entry = {
  photoId: "selected", groupIds: ["other", "selected"], region: "",
  photos: { center: [22.43, 114.16], zoom: 10.5 },
  walk: { center: [22.4, 114.35], zoom: 13, id: "maclehose-section-2" },
};

test("keep both cameras and photo order on the browser entry, expose just the public key", t => {
  visit(t, "/map?mode=photos#map-views");
  history.replaceState({ other: 1 }, "");
  saveAtlasEntry(entry, "public-key");
  assert.deepEqual(readAtlasEntry(), entry);
  assert.equal(history.state.other, 1);
  assert.equal(location.search + location.hash, "?mode=photos&map-photo=public-key#map-views");
  saveAtlasEntry({ ...entry, region: "shenzhen", photoId: null, groupIds: [] }, null);
  assert.equal(history.length, 1);
  assert.equal(location.search, "?mode=photos");
  assert.equal(readAtlasEntry().region, "shenzhen");
});

test("a fresh photo link has no prior group and a lightbox entry cannot be overwritten", t => {
  visit(t, "/map?map-photo=public-key");
  assert.equal(readAtlasEntry(), undefined);
  history.pushState({ galleryLightbox: true }, "", "/photos/frame");
  saveAtlasEntry(entry, "other-key");
  assert.deepEqual(history.state, { galleryLightbox: true });
  assert.equal(location.pathname + location.search, "/photos/frame");
});
