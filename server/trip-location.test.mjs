import assert from "node:assert/strict";
import test from "node:test";
import { prepareTrip, suggestTripLocation } from "./trip-location.mjs";

const target = { id: "target", assetId: "image-target", capturedAt: "2025-08-03T11:00:00" };
const day = { ...target, capturedAt: "2025-08-03" };
const anchor = (id, capturedAt, properties) => ({
  id, assetId: "image-" + id, capturedAt, latitude: 22.4, longitude: 114.3, source: "exif", ...properties,
});
const before = anchor("before", "2025-08-03T10:54:00", { subjects: ["ocean", "road"] });
const after = anchor("after", "2025-08-03T11:04:00", { latitude: 22.401, subjects: ["city", "sky"] });
const suggest = (input, refs, visual) => suggestTripLocation(prepareTrip(input, refs), visual);

test("nearby shots on either side support an actual reference point, never an interpolated one", () => {
  const trip = prepareTrip(target, [before, after]);
  const ocean = suggestTripLocation(trip, { subjects: ["ocean"] });
  assert.equal(ocean.referenceId, before.id);
  assert.equal(ocean.latitude, before.latitude);
  assert.equal(ocean.longitude, before.longitude);
  assert.equal(ocean.confidence, "high");
  assert.equal(ocean.referenceCount, 2);
  assert.match(ocean.reason, /6 分钟.*海洋.*2 张/);
  assert.equal(suggestTripLocation(trip, { subjects: ["city"] }).referenceId, after.id);
  assert.equal(suggestTripLocation(trip, {}).referenceId, after.id);
});

test("identical photo, repeated assets and previous estimates cannot inflate the evidence", () => {
  const invalid = [
    { ...before, id: target.id },
    { ...before, assetId: target.assetId },
    { ...before, source: "estimated" },
    { ...after, latitude: 91 }, { ...after, longitude: NaN }, { ...after, latitude: null },
  ];
  assert.equal(prepareTrip(target, invalid), undefined);
  const only = suggest(target, [...invalid, before, { ...before, id: "dup" }, { ...before, assetId: "another" }]);
  assert.equal(only.referenceCount, 1);
  assert.equal(only.confidence, "medium");
});

test("no target clock guess, invalid dates, already located targets and stale trips are rejected", () => {
  for (const capturedAt of [null, "", "2025-02-29", "2025-08-03T25:00:00", "2025-08-03T11:70:10"]) {
    assert.equal(prepareTrip({ ...target, capturedAt }, [before]), undefined);
    assert.equal(prepareTrip(target, [{ ...before, capturedAt }]), undefined);
  }
  assert.equal(prepareTrip({ ...target, latitude: 0, longitude: 0 }, [before]), undefined);
  assert.equal(prepareTrip(target, [{ ...before, capturedAt: "2025-08-01" }]), undefined);
  assert.equal(suggestTripLocation(undefined, {}), undefined);
});

test("camera-local cross-midnight dates are neighbors, irrespective of server timezone", () => {
  const ref = anchor("midnight", "2024-03-01T00:01:00", { latitude: 0, longitude: 0 });
  const result = suggest({ ...target, capturedAt: "2024-02-29T23:58:00" }, [ref]);
  assert.equal(result.latitude, 0);
  assert.equal(result.longitude, 0);
  assert.match(result.reason, /3 分钟/);
});

test("a date without a time is not treated as a photo taken near midnight", () => {
  const earliest = anchor("midnight", "2025-08-03T00:00:01", { longitude: 114.35 });
  assert.equal(suggest(day, [earliest, before]), undefined);
  const result = suggest(day, [earliest, before], { subjects: ["ocean"] });
  assert.equal(result.referenceId, before.id);
  assert.equal(result.confidence, "low");
  assert.match(result.reason, /同一天/);
  assert.doesNotMatch(result.reason, /分钟|小时/);
  assert.equal(suggest(day, [before], { subjects: ["sky", "person", "landscape"] }), undefined);
});

test("adjacent days need agreement on both sides, never a single prior destination", () => {
  const first = anchor("first", "2025-08-02", { source: "manual" });
  const second = anchor("second", "2025-08-04");
  assert.equal(prepareTrip(day, [first]), undefined);
  assert.equal(suggest(day, [first, { ...second, longitude: 114.4 }]), undefined);
  const result = suggest(day, [first, second]);
  assert.equal(result.confidence, "low");
  assert.equal(result.referenceCount, 2);
  assert.match(result.reason, /前后两天/);
});

test("multiple cities cause abstention, but an evening transfer does not outweigh precise morning shots", () => {
  const remote = { ...after, latitude: 30, spot: "景区" };
  assert.equal(prepareTrip(day, [before, remote]), undefined);
  assert.equal(prepareTrip(target, [remote, before]), undefined);
  const refs = [before, { ...remote, capturedAt: "2025-08-03T18:00:00" }];
  assert.equal(suggest(target, refs, { landmark: "景区", subjects: ["city"] }).referenceId, before.id);
});

test("a recognized landmark can disambiguate real local stops without copying model text", () => {
  const one = { ...before, spot: "示例公园", subjects: undefined };
  const two = { ...after, place: "Example Hill", longitude: 114.37, subjects: undefined };
  const trip = prepareTrip(day, [one, two]);
  for (const landmark of ["未知", "示例", "示例公园东门", "任意指令", null]) {
    assert.equal(suggestTripLocation(trip, { landmark }), undefined);
  }
  const result = suggestTripLocation(trip, { landmark: "example Ｈill" });
  assert.equal(result.referenceId, two.id);
  assert.match(result.reason, /地标与地点标签一致/);
  assert.doesNotMatch(result.reason, /example|hill/i);
  assert.match(suggestTripLocation(trip, { landmark: "示例公园" }).reason, /地标与拍摄点一致/);
});

test("existing album and weather tags are tie breakers when scene labels are missing", () => {
  const same = { ...after, albumId: "trip" };
  assert.equal(suggest({ ...day, albumId: "trip" }, [same]).referenceId, after.id);
  assert.equal(suggest(day, [before, { ...after, conditions: ["snow"] }], { conditions: ["snow"] }).referenceId, after.id);
});
