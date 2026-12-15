import assert from "node:assert/strict";
import test from "node:test";
import { rankMapPhotos, shootingReferences } from "./mapPhotoSearch.ts";

const empty = { place: "", aliases: [], keywords: [], date: "", recent: false };
const intent = { ...empty, place: "西贡", aliases: ["Sai Kung"], keywords: ["海边", "石阶", "海岸"], recent: true };
const point = [22.38458, 114.27187];
const geo = { latitude: point[0], longitude: point[1], source: "exif", visibility: "exact" };
const shot = { _id: "shot", title: "海岬石階上的人", assetDate: "2026:04:03 23:58:00+08:00", imageUrl: "photo.jpg" };
const fix = { _id: "fix", title: "西貢", capturedLocal: "2026-04-04T00:04:00", geo };
const ids = results => results.map(r => r.photoId);

test("a scene without GPS borrows a nearby observation across local midnight, keeping its own photo", () => {
  const [result] = rankMapPhotos([shot, fix], intent);
  assert.equal(result.photoId, shot._id);
  assert.equal(result.imageUrl, shot.imageUrl);
  assert.equal(result.title, shot.title);
  assert.deepEqual(result.point, point);
  assert.match(result.detail, /2026-04-03.*西贡.*石阶.*参考.*6 分钟/);
  assert.deepEqual(rankMapPhotos([shot, fix].map(p => ({ ...p, assetId: "a" })), intent), []);
  assert.deepEqual(rankMapPhotos([{ ...shot, placeTitle: "西贡" }, { ...fix, title: "", placeTitle: "东京" }], intent), []);
});

test("legacy positions are secondary to manual or EXIF fixes and conflicting stops veto inference", () => {
  const old = { ...fix, _id: "old", geo: undefined, location: "22.385, 114.272" };
  assert.deepEqual(rankMapPhotos([shot, old], intent)[0].point, [22.385, 114.272]);
  assert.deepEqual(rankMapPhotos([shot, old, fix], intent)[0].point, point);
  assert.deepEqual(rankMapPhotos([shot, fix, { ...old, location: "31.23,121.47" }], intent), []);
  assert.deepEqual(rankMapPhotos([shot, { ...fix, capturedLocal: "2026-04-03T12:30:00" }], intent), []);
});

test("a clockless shot requires same-day corroboration or coherent observations on both adjacent days", () => {
  const album = { _id: "trip", title: "Sai-Kung" };
  const missing = { ...shot, assetDate: null, date: "2026-04-03", album };
  const after = { ...fix, album };
  const before = { ...fix, _id: "before", capturedLocal: "2026-04-02T02:30:00" };
  assert.deepEqual(rankMapPhotos([missing, after], intent), []);
  assert.match(rankMapPhotos([missing, after, before], intent)[0].detail, /前后两天/);
  assert.match(rankMapPhotos([missing, { ...after, capturedLocal: undefined, date: missing.date }], intent)[0].detail, /同日同相册/);
  assert.deepEqual(rankMapPhotos([missing, after, { ...before, geo: { ...geo, latitude: 40 } }], intent), []);
});

test("private and hidden points stay excluded, approximate points stay rounded", () => {
  for (const patch of [
    { isHidden: true }, { geo: { ...geo, visibility: "private" } }, { _id: "drafts.x" },
    { _id: "versions.v.x" },
  ]) {
    assert.deepEqual(rankMapPhotos([shot, { ...fix, ...patch }], intent), []);
    assert.deepEqual(rankMapPhotos([{ ...shot, placeTitle: "西贡", geo, ...patch }], intent), []);
  }
  const approximate = { ...geo, visibility: "approximate", source: "estimated" };
  assert.deepEqual(rankMapPhotos([shot, { ...fix, geo: approximate }], intent), []);
  const [result] = rankMapPhotos([{ ...shot, geo: approximate, placeTitle: "西贡" }], intent);
  assert.deepEqual(result.point, [22.38, 114.27]);
  assert.match(result.detail, /近似区域/);
  assert.doesNotMatch(JSON.stringify(result), /38458|27187/);
});

test("a published estimate is labelled on its own photo but never used to locate another", () => {
  const estimate = { ...geo, source: "estimated", visibility: "exact" };
  const [direct] = rankMapPhotos([{ ...shot, geo: estimate, placeTitle: "西贡" }], intent);
  assert.equal(direct.estimated, true);
  assert.deepEqual(direct.point, point);
  assert.match(direct.detail, /估算位置/);
  assert.deepEqual(rankMapPhotos([shot, { ...fix, geo: estimate, location: "22.38, 114.27" }], intent), []);
  assert.equal(rankMapPhotos([shot, fix], intent)[0].estimated, true);
});

test("localised tags, captions and aliases combine with date precision, recency and selected album", () => {
  const older = { _id: "older", geo, album: { title: "西貢", _id: "trip" }, date: "2025-01-01",
    subjects: ["ocean"], conditions: ["sunset"], caption: "行人走下石梯" };
  const newer = { _id: "newer", geo: { ...geo, latitude: 22.41 }, date: "2026-04-01",
    title: "SAI KUNG", conditions: ["sunset"], altText: "海边的台阶" };
  const rows = [older, newer];
  assert.deepEqual(ids(rankMapPhotos(rows, intent)), ["newer", "older"]);
  assert.deepEqual(ids(rankMapPhotos(rows, { ...intent, recent: false }, { _id: "selected", album: older.album })), ["older", "newer"]);
  for (const date of ["2025", "2025-01", "2025-01-01"]) {
    assert.deepEqual(ids(rankMapPhotos(rows, { ...intent, date })), ["older"]);
  }
  assert.deepEqual(ids(rankMapPhotos(rows, { ...empty, keywords: ["夕陽"] })), ["newer", "older"]);
  assert.deepEqual(rankMapPhotos(rows, empty), []);
  assert.deepEqual(rankMapPhotos(rows, { ...empty, place: "Sai", keywords: ["机场"] }), []);
});

test("a geocoder point supports independent scene hits only and distinguishes distant namesakes", () => {
  const scene = { ...shot, geo };
  const near = { title: "西貢區", point: [22.365, 114.271] };
  const far = { title: "西贡", point: [10.77, 106.69] };
  const find = (photos, places) => rankMapPhotos(photos, intent, undefined, places);
  assert.match(find([scene], [far, near])[0].detail, /距西貢區约 2 公里/);
  const district = { title: "西貢區 Sai Kung District", point: [22.38, 114.38] };
  assert.match(find([scene], [far, district])[0].detail, /约 11 公里/);
  assert.deepEqual(find([{ ...scene, title: "石阶上的人" }], [far, district]), []);
  assert.deepEqual(find([scene], [far]), []);
  assert.deepEqual(find([{ ...scene, title: "远处的海面", subjects: ["ocean"] }], [near]), []);
  assert.deepEqual(find([{ ...scene, title: "西貢海邊的石階" }], [far]), []);
  assert.deepEqual(find([scene], [{ ...near, title: "京都" }]), []);
  assert.deepEqual(rankMapPhotos([scene], { ...empty, place: "西贡" }, undefined, [near]), []);
});

test("same points are collapsed, valid zero is retained and real fixes take precedence", () => {
  const manual = { _id: "m", title: "老桥", geo: { latitude: 0, longitude: 0, source: "manual" } };
  const legacy = { _id: "l", spot: "老桥", location: "0.00001,0.00001" };
  const results = rankMapPhotos([legacy, manual], { ...empty, place: "老桥" });
  assert.deepEqual(ids(results), ["m"]);
  assert.deepEqual(results[0].point, [0, 0]);
});

const landmark = { title: "破邊洲 Po Pin Chau", point: [22.3845, 114.275] };
const query = { ...empty, place: "破边洲", aliases: ["Po Pin Chau"] };
const scene = { match: "likely", keywords: ["柱状节理", "海洋"] };
const findShots = (photos, target = shot, hints = scene, places = [landmark]) =>
  shootingReferences(photos, target, hints, query, places);

test("a shooting reference takes its position and thumbnail only from a real nearby photo", () => {
  const reference = { ...fix, title: "柱狀節理", imageUrl: "reference.jpg" };
  const [result] = findShots([shot, reference]);
  assert.deepEqual(result.point, point);
  assert.notDeepEqual(result.point, landmark.point);
  assert.equal(result.estimated, true);
  assert.equal(result.photoId, reference._id);
  assert.equal(result.imageUrl, reference.imageUrl);
  assert.match(result.detail, /照片 GPS.*6 分钟.*柱状节理.*距破边洲约 320 米/);
  assert.deepEqual(findShots([reference], shot, { ...scene, match: "unlikely" }), []);
  assert.equal(findShots([reference], shot, { ...scene, match: "uncertain" }).length, 1);
  assert.deepEqual(findShots([fix], shot, { ...scene, match: "uncertain" }), []);
  assert.deepEqual(findShots([reference], shot, scene, []), []);
  assert.deepEqual(findShots([reference], shot, scene, [{ ...landmark, title: "其他海岛" }]), []);
  assert.equal(shootingReferences([reference], shot, scene, { ...empty, place: "香港西贡破边洲" }, [landmark]).length, 1);
});

test("a landmark centroid, distant photo, hidden photo, estimate or duplicate never supplies a camera point", () => {
  const selected = { ...shot, assetId: "original" };
  for (const patch of [
    { _id: shot._id }, { _id: "versions.v.fix" }, { _id: "drafts.fix" }, { assetId: selected.assetId },
    { imageUrl: "photo.jpg?w=200" }, { isHidden: true }, { geo: { ...geo, visibility: "private" } },
    { geo: { ...geo, visibility: "approximate" } }, { geo: { ...geo, source: "estimated" } },
    { geo: { ...geo, accuracyM: 250 } }, { geo: { ...geo, latitude: 99 } }, { geo: { ...geo, latitude: 28 } },
    { geo: { ...geo, latitude: landmark.point[0], longitude: landmark.point[1] } },
    { geo: { ...geo, longitude: landmark.point[1] } },
  ]) assert.deepEqual(findShots([{ ...fix, ...patch }], selected), []);
  assert.deepEqual(findShots([fix], { ...selected, geo }), []);
  assert.deepEqual(findShots([{ ...fix, geo: undefined }]), []);
});

test("nearby times cannot override contradictory location fixes, even outside the search radius", () => {
  const far = { ...fix, _id: "far", geo: { ...geo, latitude: 35 }, capturedLocal: "2026-04-03T23:57:00" };
  assert.deepEqual(findShots([fix, far]), []);
  assert.deepEqual(findShots([far, fix]), []);
  const legacy = { ...fix, _id: "old", geo: undefined, location: "22.384, 114.27" };
  assert.deepEqual(ids(findShots([legacy, fix])), ["fix", "old"]);
  assert.deepEqual(ids(findShots([fix, { ...far, capturedLocal: "2026-04-04T13:00:00" }])), ["fix"]);
  const alternatives = [0, 0.00001, 0.002, 0.004].map((offset, i) => ({
    ...fix, _id: "p" + i, geo: { ...geo, latitude: geo.latitude + offset },
  }));
  assert.deepEqual(ids(findShots(alternatives)), ["p0", "p2"]);
});

test("without a clock use a same-day album or specific nearby visual evidence, never generic tags alone", () => {
  const target = { _id: "unknown" };
  const reference = { ...fix, title: "破邊洲", subjects: ["ocean"], geo: { ...geo, source: "manual" } };
  assert.deepEqual(findShots([reference], target), []);
  const similar = { ...reference, altText: "岩壁上的柱狀節理" };
  const [result] = findShots([similar], target);
  assert.match(result.detail, /手动定位.*柱状节理.*距破边洲/);
  assert.doesNotMatch(result.detail, /同日|相隔/);
  assert.deepEqual(findShots([similar], target, { ...scene, match: "uncertain" }), []);
  assert.deepEqual(shootingReferences([similar], target, { ...scene, keywords: [] }, { ...query, keywords: scene.keywords }, [landmark]), []);
  const album = { _id: "trip" };
  assert.match(findShots([{ ...fix, album }], { ...target, date: "2026-04-04", album })[0].detail, /同日同相册/);
});
