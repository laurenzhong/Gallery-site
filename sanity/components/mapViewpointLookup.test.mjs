import assert from "node:assert/strict";
import test from "node:test";
import { matchesViewpoint, searchMapViewpoints } from "./mapViewpointLookup.ts";

const signal = new AbortController().signal;
const feature = (name, id, coordinates, tag = "tourism:viewpoint", extra = {}) => {
  const [osm_key, osm_value] = tag.split(":");
  return {
    geometry: { type: "Point", coordinates },
    properties: { name, osm_key, osm_value, osm_type: "N", osm_id: id, ...extra },
  };
};
const response = (...features) => Response.json({ features });
const area = { district: "西貢區 Sai Kung District", state: "香港 Hong Kong" };
const island = feature("破邊洲 Po Pin Chau", 191174810, [114.3784988, 22.358381], "place:islet", { ...area, osm_type: "W" });
const platform = feature("破邊洲觀景台 Po Pin Chau Viewing Platform", 5297498061, [114.3773846, 22.358285], "tourism:viewpoint", area);

test("the island, its summit and its named viewing platform remain distinct", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url);
    return response(island, feature("破邊洲頂 Po Pin Chau Teng", 9682020110, [114.3783521, 22.3584228], "natural:peak"), platform);
  });
  const { landmarks, viewpoints } = await searchMapViewpoints("破边洲", [], signal);
  assert.deepEqual(landmarks.map(p => p.title), ["破邊洲 Po Pin Chau"]);
  assert.equal(matchesViewpoint(landmarks[0], ["破边洲"]), false);
  assert.deepEqual(viewpoints.map(p => p.point), [[22.358285, 114.3773846]]);
  const view = viewpoints[0];
  assert.equal(view.provider, "osm");
  assert.equal(view.url, "https://www.openstreetmap.org/node/5297498061");
  assert.equal(view.estimated, true);
  assert.equal(view.viewpointOfLandmark, true);
  for (const name of ["破边洲观景台", "破邊洲觀景臺", "香港西贡破边洲观景平台", "Po Pin Chau Viewing Platform", "Po Pin Chau Viewpoint"]) {
    assert.equal(matchesViewpoint(view, [name]), true, name);
  }
  for (const name of ["破边洲", "Po Pin Chau", "观景台", "Po Pin Chau Teng", "上海破边洲观景台", "破边洲观景台附近"]) {
    assert.equal(matchesViewpoint(view, [name]), false, name);
  }
  assert.equal(matchesViewpoint(view, []), false);
  const cached = await searchMapViewpoints("破邊洲", ["破边洲观景台"], signal);
  assert.deepEqual(cached.viewpoints, viewpoints);
  assert.deepEqual(calls.map(url => url.searchParams.get("q")), ["破邊洲"]);
});

test("a single nearby lookup checks all proposed names locally and never trusts an island centre, distant or mismatched result", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    if (url.pathname === "/api/") return response(island);
    return response(
      platform, feature("東壩觀景點 East Dam Viewpoint", 13116320316, [114.3719076, 22.361418]),
      feature("撿豬灣一號觀景點 Kim Chu Wan Viewpoint 1", 13116320311, [114.3748123, 22.3582885]),
      feature("破邊洲 Po Pin Chau", 3, [114.3775, 22.359]),
      feature("中心觀景台", 4, [114.378499, 22.35838]),
      feature("遠方觀景台", 5, [121.608, 24.658]),
      feature("公園觀景台", 6, [114.375, 22.359], "leisure:park"),
      feature("無來源觀景台", -7, [114.375, 22.3595]),
      feature("東壩觀景點", 8, [114.371909, 22.361418]),
    );
  });
  const names = ["东坝观景台", "破边洲", "中心观景台", "远方观景台", "公园观景台", "無來源觀景台", "private@example.org"];
  const results = await searchMapViewpoints("香港西贡破边洲", names, signal);
  assert.deepEqual(results.landmarks.map(p => p.title), ["破邊洲 Po Pin Chau"]);
  assert.deepEqual(results.viewpoints.map(p => p.title), ["破邊洲觀景台 Po Pin Chau Viewing Platform", "東壩觀景點 East Dam Viewpoint"]);
  assert.equal(results.viewpoints[0].viewpointOfLandmark, true);
  assert.equal(results.viewpoints[1].viewpointOfLandmark, undefined);
  assert.equal(matchesViewpoint(results.viewpoints[1], ["东坝观景台"]), true);
  assert.deepEqual(await searchMapViewpoints("香港西贡破边洲", names, signal), results);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.searchParams.get("q"), "香港 西貢 破邊洲");
  const { url, init } = calls[1];
  assert.equal(url.origin + url.pathname, "https://photon.komoot.io/reverse");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    lat: "22.358381", lon: "114.3784988", radius: "2", limit: "12", lang: "default", osm_tag: "tourism:viewpoint",
  });
  assert.equal(init.body, undefined);
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.redirect, "error");
});

test("English searches retain the bilingual label of the same verified OSM viewpoint", async t => {
  t.mock.method(globalThis, "fetch", async url => url.pathname === "/api/" ? response(
    feature("Po Pin Chau", 191174810, island.geometry.coordinates, "place:islet", { osm_type: "W" }),
    feature("Po Pin Chau Viewing Platform", 5297498061, platform.geometry.coordinates),
  ) : response(platform));
  const { viewpoints } = await searchMapViewpoints("Po Pin Chau", ["破边洲观景台"], signal);
  assert.equal(viewpoints.length, 1);
  assert.equal(viewpoints[0].viewpointOfLandmark, true);
  assert.equal(matchesViewpoint(viewpoints[0], ["破边洲观景台"]), true);
  assert.equal(matchesViewpoint(viewpoints[0], ["Po Pin Chau Viewing Platform"]), true);
});

test("do not infer a shooting position from an invalid, ambiguous or fuzzy landmark", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url.searchParams.get("q"));
    if (calls.length === 1) return response(
      feature("Twin Peak", 1, [-125, 40], "natural:peak"), feature("Twin Peak", 2, [-120, 30], "natural:peak"),
      feature("Twin Peak Viewpoint", 3, [-125.001, 40]),
    );
    return response(feature("South Park West", 4, [1, 2], "leisure:park"), feature("South Park Viewpoint", 5, [1.001, 2]));
  });
  for (const input of ["", "我家", "22.3, 114.3", "private@example.org", "Twin Peak", "South Park"]) {
    const { viewpoints } = await searchMapViewpoints(input, ["Twin Peak Viewpoint", "South Park Viewpoint"], signal);
    assert.deepEqual(viewpoints, []);
  }
  assert.deepEqual(calls, ["Twin Peak", "South Park"]);
});

test("late responses obey cancellation and a failed nearby search does not invent a camera position", async t => {
  const controller = new AbortController();
  let requests = 0;
  t.mock.method(globalThis, "fetch", async url => {
    requests++;
    if (url.pathname === "/api/") return response(feature("East Bay", 1, [2, 3], "natural:bay"));
    if (requests === 2) {
      controller.abort();
      return response(feature("East Bay Viewpoint", 2, [2.001, 3]));
    }
    return new Response("", { status: 429 });
  });
  await assert.rejects(searchMapViewpoints("East Bay", [], controller.signal), { name: "AbortError" });
  const result = await searchMapViewpoints("East Bay", ["East Bay Viewpoint"], signal);
  assert.equal(result.landmarks.length, 1);
  assert.deepEqual(result.viewpoints, []);
  assert.equal(requests, 3);
});
