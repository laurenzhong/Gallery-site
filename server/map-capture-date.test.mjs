import assert from "node:assert/strict";
import fs from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { mapCaptureIndex } from "../scripts/map-capture-index.mjs";
import { mapCaptureDate } from "./map-capture-date.mjs";

const hash = "a".repeat(40);
const assetId = `image-${hash}-3200x2400-jpg`;

test("the private index contains only asset hashes and valid local times with release priority", () => {
  const b = "b".repeat(40), c = "c".repeat(40);
  const frames = [hash, b, c].map(hash => ({ hash, at: "2024-02-29T10:11:12", title: "unused" }));
  const archive = [hash, b].map(hash => ({ hash, capturedAt: "2024:02:29 16:20:01", latitude: 52, src: "unused" }));
  const release = { [hash]: "2024-02-29T17:18:19", [b]: "2024-02-30T00:00:00", filename: "2024-01-01T01:23:45" };
  assert.deepEqual(mapCaptureIndex(archive, frames, release), {
    [hash]: "2024-02-29T17:18:19", [b]: "2024-02-29T16:20:01", [c]: "2024-02-29T10:11:12",
  });
  assert.deepEqual(mapCaptureIndex([], [], undefined), {});
});

test("prefer direct camera times and preserve the local day across timezone offsets", () => {
  const photo = { assetId, capturedLocal: "2025-12-31T23:59:59.123-08:00", assetDate: "2026:01:01 00:01:02+0800" };
  assert.equal(mapCaptureDate(photo), "2025-12-31T23:59:59");
  assert.equal(mapCaptureDate({ ...photo, capturedLocal: "invalid" }), "2026-01-01T00:01:02");
});

test("join the private index only by a complete Sanity image asset ID and read once", t => {
  const read = t.mock.method(fs, "readFileSync", (file, encoding) => {
    assert.equal(file, resolve("dist-ssr/photo-capture-dates.json"));
    assert.equal(encoding, "utf8");
    return JSON.stringify({ [hash]: "2025-05-01T22:23:24" });
  });
  for (const other of [hash, `file-${hash}-jpg`, assetId + "?w=640", "test.jpg"]) {
    assert.equal(mapCaptureDate({ assetId: other }), undefined);
  }
  assert.equal(read.mock.callCount(), 0);
  assert.equal(mapCaptureDate({ assetId, assetDate: 0, date: "2024-06-01" }), "2025-05-01T22:23:24");
  assert.equal(mapCaptureDate({ assetId: assetId.replace(hash, "e".repeat(40)), date: "2024-06-01" }), "2024-06-01");
  assert.equal(read.mock.callCount(), 1);
});

test("missing build and absent EXIF leave a calendar day or no value, never invented midnight", async t => {
  const local = await import("./map-capture-date.mjs?unbuilt");
  t.mock.method(fs, "readFileSync", () => { throw Object.assign(new Error(), { code: "ENOENT" }); });
  assert.equal(local.mapCaptureDate({ assetId, date: "2024-02-29" }), "2024-02-29");
  for (const date of [undefined, 0, "0000-00-00", "2025-02-29", "2024-13-01", "2024-01-01T12:34:56"]) {
    assert.equal(local.mapCaptureDate({ assetId, date }), undefined);
  }
});
