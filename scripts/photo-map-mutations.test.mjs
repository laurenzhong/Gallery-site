import assert from "node:assert/strict";
import test from "node:test";
import { Patch } from "@sanity/client";
import { appendRouteStopPhotos, updateMapPhotoAlbums } from "../sanity/components/photoMapMutations.ts";

function routeFixture(stops, onFirstRead) {
  const doc = { _id: "route", _rev: "1", stops };
  const writes = [];
  const client = {
    async getDocument() {
      const snapshot = structuredClone(doc);
      if (onFirstRead) {
        onFirstRead(doc);
        doc._rev += "x";
        onFirstRead = undefined;
      }
      return snapshot;
    },
    patch(id) { return new Patch(id, {}, client); },
    async mutate({ patch }) {
      assert.equal(patch.id, "route");
      if (patch.ifRevisionID !== doc._rev) throw Object.assign(Error("revision changed"), { statusCode: 409 });
      const field = patch.insert?.after ?? Object.keys(patch.set)[0];
      const match = /^stops\[_key==(.*?)\]\.photos(\[-1\])?$/.exec(field);
      assert.ok(match);
      const stop = stops.find(({ _key }) => _key === JSON.parse(match[1]));
      if (patch.insert) stop.photos.push(...patch.insert.items);
      else stop.photos = patch.set[field];
      doc._rev += "x";
      writes.push(patch);
    },
  };
  return { client, writes };
}

test("reordering route stops preserves the target, existing reference keys and other stops", async () => {
  const old = { _key: "existing-key", _ref: "first", _type: "reference", _weak: true };
  const stops = [{ _key: "A", photos: [old] }, { _key: "B", photos: [] }];
  const { client, writes } = routeFixture(stops, (doc) => doc.stops.reverse());
  assert.equal(await appendRouteStopPhotos(client, "route", "A", ["first", "next", "next"]), 1);
  assert.deepEqual(stops[0], { _key: "B", photos: [] });
  const [existing, appended] = stops[1].photos;
  assert.deepEqual(existing, old);
  assert.equal(appended._ref, "next");
  assert.ok(appended._key);
  assert.equal(writes[0].insert.after, 'stops[_key=="A"].photos[-1]');
});

test("concurrent editors on an empty stop preserve both additions and share one overlapping reference", async () => {
  const stops = [{ _key: "A" }];
  const { client, writes } = routeFixture(stops);
  const counts = await Promise.all([
    appendRouteStopPhotos(client, "route", "A", ["shared", "left"]),
    appendRouteStopPhotos(client, "route", "A", ["shared", "right"]),
  ]);
  const refs = stops[0].photos;
  assert.deepEqual(counts.sort(), [1, 2]);
  assert.deepEqual(refs.map(({ _ref }) => _ref).sort(), ["left", "right", "shared"]);
  assert.equal(new Set(refs.map(({ _key }) => _key)).size, 3);
  assert.equal(await appendRouteStopPhotos(client, "route", "A", ["shared"]), 0);
  assert.equal(writes.length, 2);
});

test("concurrent deletion of the selected stop is reported without writing to another stop", async () => {
  const stops = [{ _key: "A" }, { _key: "B" }];
  const { client, writes } = routeFixture(stops, (doc) => doc.stops.shift());
  await assert.rejects(appendRouteStopPhotos(client, "route", "A", ["photo"]), /标注点已不存在/);
  assert.deepEqual(stops, [{ _key: "B" }]);
  assert.equal(writes.length, 0);
});

test("album batches report 49 successes and one failure, then retry only that photo", async () => {
  const ids = Array.from({ length: 50 }, (_, index) => `photo-${index}`);
  const saved = new Map();
  const writes = [];
  let active = 0, peak = 0, fail = true;
  const client = {
    patch(id) { return new Patch(id, {}, client); },
    async mutate({ patch }) {
      writes.push(patch.id);
      active++;
      peak = Math.max(active, peak);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      if (patch.id === "photo-23" && fail) throw Error("temporary failure");
      if (patch.unset) saved.delete(patch.id);
      else saved.set(patch.id, patch.set.album._ref);
    },
  };
  const batches = [];
  await updateMapPhotoAlbums(client, ids, "album", (batch) => batches.push(batch));
  assert.equal(peak, 4);
  assert.equal(batches.length, 13);
  assert.equal(saved.size, 49);
  const retry = batches.flatMap(({ failed }) => failed);
  assert.deepEqual(retry, ["photo-23"]);
  fail = false;
  await updateMapPhotoAlbums(client, retry, "album", (batch) => assert.deepEqual(batch.saved, retry));
  assert.deepEqual(writes.slice(50), retry);
  assert.equal(saved.size, 50);
  await updateMapPhotoAlbums(client, retry, "", (batch) => assert.deepEqual(batch.saved, retry));
  assert.equal(saved.has("photo-23"), false);
});
