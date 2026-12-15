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

async function mount(t) {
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
  const helpers = {
    "./mapSearchRequest": { parseMapSearch: async (_, text, signal) => {
      state.sent.push(text);
      state.signal = signal;
      if (state.delay) await state.delay;
      if (state.modelError) throw Error("无法解析描述");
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
  await act(async () => root.render(createElement(module.exports.MapPlacePicker, {
    client: {}, photos: gallery, nearby: [{ title: "本地测试地点", point: [31, 120] }],
    select: item => state.picked.push(item), disabled: false,
  })));
  const field = document.querySelector("input");
  const input = async value => act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const click = async text => act(async () => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent.includes(text));
    assert.ok(button, "Missing button " + text);
    button.click();
  });
  return { state, input, click, text: () => document.body.textContent };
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
