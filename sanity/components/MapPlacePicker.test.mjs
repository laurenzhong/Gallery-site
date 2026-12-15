import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

const intent = {
  place: "西贡", aliases: ["Sai Kung"], keywords: ["石阶", "海边"], date: "", recent: true,
  captureTimes: [{ assetId: "old", capturedAt: "2026-05-01T19:03:12" }],
};
const fixturePoint = [22.3814, 114.2733];
const gallery = [
  { _id: "old", assetId: "old", title: "海岬石阶上的人",
    geo: { source: "manual", visibility: "exact", latitude: fixturePoint[0], longitude: fixturePoint[1] } },
  { _id: "private", title: "私人海岸石阶", geo: { visibility: "private", latitude: 22.383, longitude: 114.27 } },
];

async function mount(t, selectedPhotos = []) {
  const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true });
  const { document } = window;
  const restore = [];
  for (const [key, value] of Object.entries({ window, document, IS_REACT_ACT_ENVIRONMENT: true })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    restore.push(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.querySelector("main"));
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
    restore.forEach(fn => fn());
  });
  const state = { sent: [], maps: [], picked: [], intent, mapError: false };
  const view = { title: "破邊洲觀景台", estimated: true, provider: "osm", point: [22.358285, 114.3773846], viewpointOfLandmark: true };
  const island = { title: "破邊洲", provider: "osm", point: [22.358381, 114.3784988] };
  const helpers = {
    "./mapViewpointLookup": {
      matchesViewpoint: (_, names) => names.includes("破边洲观景台"),
      searchMapViewpoints: async (term, names) => {
        state.maps.push(term);
        state.proposals = names;
        if (state.mapError) throw Error("地图服务暂时不可用");
        return { landmarks: [island], viewpoints: state.noView ? [] : [view] };
      },
    },
    "./mapSearchRequest": { parseMapSearch: async (_, text, signal, photos) => {
      (state.batches ??= []).push(photos);
      state.sent.push(text);
      state.signal = signal;
      if (state.delay) await state.delay;
      if (state.modelError) throw Error("无法解析描述");
      if (photos && state.shots) return { place: "破边洲", keywords: [], date: "", recent: false, aliases: [],
        shots: photos.map((p, index) => ({ index, match: "likely", keywords: [], viewpoints: ["破边洲观景台"],
          clue: "对岸为海蚀崖", ...state.shots[p._id] })) };
      return state.intent;
    } },
    "./mapPlaceSearch": { searchMapPlaces: async text => {
      state.maps.push(text);
      if (state.mapError) throw Error("地图服务暂时不可用");
      return [{ title: "西貢 Sai Kung", point: [22.38, 114.27], provider: "osm", detail: "香港" }];
    } },
  };
  const result = await build({ entryPoints: ["sanity/components/MapPlacePicker.tsx"], platform: "node", format: "cjs",
    bundle: true, write: false, jsx: "automatic", external: ["react", ...Object.keys(helpers)] });
  const require = createRequire(import.meta.url);
  const module = { exports: {} };
  Function("module", "exports", "require", result.outputFiles[0].text)(
    module, module.exports, name => helpers[name] ?? require(name));
  const inspect = (landmark, viewpoint) => { state.preview = { landmark, viewpoint }; };
  const render = async selection => act(async () => root.render(createElement(module.exports.MapPlacePicker, {
    selectedPhotos: selection, inspect, selectShots: (item, ids) => state.picked.push({ item, ids }),
    client: {}, photos: gallery, nearby: [{ title: "本地测试地点", point: [31, 120] }],
    select: item => state.picked.push(item), disabled: false,
  })));
  await render(selectedPhotos);
  const input = async value => act(async () => {
    const field = document.querySelector("input");
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const click = async text => act(async () => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent.includes(text));
    assert.ok(button, "Missing button " + text);
    button.click();
  });
  return { state, input, click, render, text: () => document.body.textContent };
}

test("typing and choosing a known place stays local, an explicit name lookup uses no model", async t => {
  const { state, input, click, text } = await mount(t);
  await input("本地");
  await click("本地测试地点");
  assert.equal(state.picked.length, 1);
  await input("海岬石阶");
  assert.match(text(), /海岬石阶上的人/);
  assert.deepEqual(state.maps, []);
  await input("香港西贡");
  await click("搜地图");
  assert.deepEqual(state.maps, ["香港西贡"]);
  assert.deepEqual(state.sent, []);
  assert.match(text(), /OpenStreetMap/);
  assert.equal(state.picked.length, 1);
});

test("a description supplies only a place name to maps, reuses camera times and never selects automatically", async t => {
  const { state, input, click, text } = await mount(t);
  const query = "上次在西贡海边有石阶的地方";
  await input(query);
  assert.deepEqual(state.sent, []);
  await click("AI 查找");
  assert.deepEqual(state.sent, [query]);
  assert.deepEqual(state.maps, ["西贡"]);
  assert.equal(state.picked.length, 0);
  assert.match(text(), /海岬石阶上的人/);
  assert.match(text(), /2026-05-01/);
  assert.doesNotMatch(text(), /私人海岸石阶/);
  await click("海岬石阶上的人");
  assert.deepEqual(state.picked[0].point, fixturePoint);
  await click("查看候选地点");
  await click("AI 查找");
  assert.equal(state.sent.length, 1);
  assert.equal(state.maps.length, 1);
});

test("no named place, model errors and cancellations do not leak the description to the geocoder", async t => {
  const { state, click, input, text } = await mount(t);
  state.intent = { ...intent, place: "", aliases: [] };
  await input("上次拍到石阶的地方");
  await click("AI 查找");
  assert.match(text(), /海岬石阶上的人/);
  state.modelError = true;
  await input("上次旅行的照片");
  await click("AI 查找");
  assert.match(text(), /无法解析描述/);
  state.modelError = false;
  state.intent = intent;
  const timer = Promise.withResolvers();
  state.delay = timer.promise;
  await input("上次西贡");
  await click("AI 查找");
  await input("清水寺");
  assert.equal(state.signal.aborted, true);
  await act(async () => timer.resolve());
  assert.deepEqual(state.maps, []);
  assert.doesNotMatch(text(), /海岬石阶上的人/);
});

test("map failure retains independent photo matches and retries without billing for another interpretation", async t => {
  const { state, click, input, text } = await mount(t);
  state.mapError = true;
  state.intent = { ...intent, place: "海岬" };
  await input("上次在海岬拍过的石阶");
  await click("AI 查找");
  assert.match(text(), /海岬石阶上的人/);
  assert.match(text(), /地图服务暂时不可用/);
  state.mapError = false;
  await click("AI 查找");
  assert.equal(state.sent.length, 1);
  assert.deepEqual(state.maps, ["海岬", "海岬"]);
});

const selection = Array.from({ length: 8 }, (_, i) =>
  ({ _id: "p" + i, assetId: "image-" + String(i).padStart(40, "0") + "-1080x960-jpg", title: "图" + i }));

test("a bare landmark and selected photos run vision, only a supported viewpoint can be previewed", async t => {
  const { state, input, click, text } = await mount(t, [
    ...selection.slice(0, 3), { ...selection[3], aiEnabled: false }, { ...selection[4], isHidden: true },
    { ...selection[5], geo: { visibility: "private" } },
  ]);
  state.shots = { p1: { match: "unlikely", clue: "室内" }, p2: { viewpoints: [] } };
  await input("破边洲");
  assert.equal(document.querySelectorAll("input[type=search]").length, 1);
  assert.doesNotMatch(text(), /搜地名|AI 描述找地点/);
  assert.match(text(), /跳过 3 张/);
  assert.deepEqual(state.sent, []);
  await click("找拍摄点");
  assert.deepEqual(state.batches, [selection.slice(0, 3).map(({ _id, assetId }) => ({ _id, assetId }))]);
  assert.deepEqual(state.sent, ["破边洲"]);
  assert.deepEqual(state.maps, ["破边洲"]);
  assert.deepEqual(state.proposals, ["破边洲观景台"]);
  assert.match(text(), /不太符合.*室内/);
  assert.equal(state.preview.viewpoint.title, "破邊洲觀景台");
  await click("查看破邊洲");
  assert.equal(state.preview.landmark.title, "破邊洲");
  assert.equal(state.picked.length, 0);
  await click("破邊洲觀景台");
  assert.deepEqual(state.picked[0].ids, ["p0", "p2"]);
  assert.equal(state.picked[0].item.estimated, true);
  assert.notDeepEqual(state.picked[0].item.point, state.preview.landmark.point);
  await click("查看候选地点");
  await click("找拍摄点");
  assert.equal(state.batches.length, 1);
});

test("multiple groups, map outages and retries never replay completed vision requests", async t => {
  const { state, input, click, text } = await mount(t, selection);
  state.shots = {};
  state.mapError = true;
  await input("破边洲");
  await click("找拍摄点");
  assert.match(text(), /地图服务暂时不可用/);
  assert.deepEqual(state.batches.map(batch => batch.length), [6, 2]);
  state.mapError = false;
  await click("找拍摄点");
  assert.equal(state.batches.length, 2);
  await click("破邊洲觀景台");
  assert.deepEqual(state.picked[0].ids, selection.map(p => p._id));
});

test("no independent viewpoint leaves the landmark on the map for reference, never as a camera pin", async t => {
  const { state, input, click, text } = await mount(t, selection.slice(0, 1));
  state.shots = {};
  state.noView = true;
  await input("破边洲");
  await click("找拍摄点");
  assert.match(text(), /没有足够线索/);
  assert.equal(state.preview.viewpoint, undefined);
  assert.equal(state.picked.length, 0);
  assert.equal(document.querySelectorAll(".gm-place").length, 0);
});

test("changing checked photos invalidates an in-flight visual search", async t => {
  const { state, input, click, render, text } = await mount(t, selection.slice(0, 2));
  const timer = Promise.withResolvers();
  state.delay = timer.promise;
  state.shots = {};
  await input("破边洲");
  await click("找拍摄点");
  await render(selection.slice(1, 3));
  assert.equal(state.signal.aborted, true);
  await act(async () => timer.resolve());
  assert.deepEqual(state.maps, []);
  assert.doesNotMatch(text(), /对岸为海蚀崖/);
  await click("找拍摄点");
  await click("破邊洲觀景台");
  assert.deepEqual(state.picked[0].ids, ["p1", "p2"]);
});
