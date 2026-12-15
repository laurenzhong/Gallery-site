import assert from "node:assert/strict";
import test from "node:test";
import { searchMapPlaces, searchPlaces } from "./mapPlaceSearch.ts";

const signal = new AbortController().signal;
const result = (pages, redirects) => Response.json({ query: { pages, redirects } });

test("rank by article match and recover missing landmark points through linked titles", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    calls.push(url);
    if (url.hostname === "zh.wikipedia.org") return result([
      { title: "另一地点", index: 2, pageid: 4, coordinates: [{ lat: 24, lon: 121 }] },
      { title: "清水寺", index: 1, pageid: 7, description: "日本京都", langlinks: [{ title: "Kiyomizu" }] },
      { title: "重复", index: 3, pageid: 6, coordinates: [{ lat: 24, lon: 121 }] },
      { title: "无效", index: 4, pageid: 3, coordinates: [{ lat: 120, lon: 181 }] },
    ]);
    assert.equal(url.hostname, "en.wikipedia.org");
    assert.equal(url.searchParams.get("titles"), "Kiyomizu");
    return result([{ title: "Kiyomizu-dera", coordinates: [{ lat: 34.995, lon: 135.785 }] }],
      [{ from: "Kiyomizu", to: "Kiyomizu-dera" }]);
  });
  const places = await searchPlaces("  京都清水寺  ", signal);
  assert.equal(calls[0].searchParams.get("gsrsearch"), "京都清水寺");
  assert.deepEqual(places.map(p => p.title), ["清水寺", "另一地点"]);
  assert.deepEqual(places[0].point, [34.995, 135.785]);
  assert.deepEqual(await searchPlaces("京都清水寺", signal), places);
  assert.equal(calls.length, 2);
});

test("empty input stays local, no results and temporary failures do not invent positions", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.hostname, "en.wikipedia.org");
    calls++;
    return calls === 1 ? new Response("", { status: 429 }) : result([]);
  });
  assert.deepEqual(await searchPlaces("  ", signal), []);
  assert.equal(calls, 0);
  await assert.rejects(searchPlaces("test town", signal), /频繁|次数/);
  assert.deepEqual(await searchPlaces("test town", signal), []);
});

test("an aborted search is not reused", async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    controller.abort();
    init.signal.throwIfAborted();
    return result([{ title: "Zero", pageid: 5, coordinates: [{lat: 0, lon: 0}] }]);
  });
  await assert.rejects(searchPlaces("Zero", controller.signal), { name: "AbortError" });
  assert.deepEqual((await searchPlaces("Zero", signal))[0].point, [0, 0]);
});

const feature = (name, coordinates, properties) => ({
  geometry: { type: "Point", coordinates },
  properties: { name, ...properties },
});

test("map search requests only a place name and reuses verified coordinates in latitude-first order", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return Response.json({ features: [feature("清水寺", [135.7844389, 34.994303], {
      osm_type: "W", osm_id: 336641107, city: "京都市", district: "京都市", state: "京都府", country: "日本",
    })] });
  });
  assert.deepEqual(await searchMapPlaces("  ", signal), []);
  assert.equal(calls.length, 0);
  const places = await searchMapPlaces("京都清水寺", signal);
  assert.deepEqual(places, [{
    provider: "osm", title: "清水寺", point: [34.994303, 135.7844389],
    detail: "京都市 · 京都府 · 日本", url: "https://www.openstreetmap.org/way/336641107",
  }]);
  assert.deepEqual(await searchMapPlaces("  京都， 清水寺  ", signal), places);
  await searchMapPlaces("香港西贡", signal);
  await searchMapPlaces("香港维多利亚港", signal);
  await searchMapPlaces("破边洲", signal);
  await searchMapPlaces("破邊洲", signal);
  await searchMapPlaces("香港西贡破边洲", signal);
  await searchMapPlaces("破边洲观景台", signal);
  await searchMapPlaces("Tokyo Tower", signal);
  assert.deepEqual(calls.map(({ url }) => Object.fromEntries(url.searchParams)), [
    { q: "京都 清水寺", limit: "8", lang: "default" },
    { q: "香港 西貢", limit: "8", lang: "default" },
    { q: "香港 維多利亞港", limit: "8", lang: "default" },
    { q: "破邊洲", limit: "8", lang: "default" },
    { q: "香港 西貢 破邊洲", limit: "8", lang: "default" },
    { q: "破邊洲觀景台", limit: "8", lang: "default" },
    { q: "Tokyo Tower", limit: "8", lang: "en" },
  ]);
  for (const { url, init } of calls) {
    assert.equal(url.origin + url.pathname, "https://photon.komoot.io/api/");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.redirect, "error");
    assert.equal(init.body, undefined);
  }
});

test("ambiguous 西贡 retains both Shenzhen and Hong Kong candidates with their areas", async t => {
  const calls = [];
  const shenzhen = feature("西贡", [114.5165726, 22.4745626], { city: "深圳市", district: "大鹏新区" });
  const hongKong = feature("西貢 Sai Kung", [114.2728277, 22.3822489], { city: "香港 Hong Kong", osm_type: "N", osm_id: 1809087008 });
  t.mock.method(globalThis, "fetch", async url => {
    const term = url.searchParams.get("q");
    calls.push(term);
    return Response.json({ features: term === "西贡" ? [shenzhen] : [hongKong, shenzhen] });
  });
  const places = await searchMapPlaces("西贡", signal);
  assert.deepEqual(places.map(place => place.detail), ["大鹏新区 · 深圳市", "香港 Hong Kong"]);
  assert.equal(places[1].url, "https://www.openstreetmap.org/node/1809087008");
  assert.deepEqual(await searchMapPlaces("西貢", signal), places.toReversed());
  assert.deepEqual(calls, ["西贡", "西貢"]);
});

test("map results exclude malformed and duplicate points and never trust links from the provider", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ features: [
    null, {}, { geometry: { type: "LineString", coordinates: [12, 34] }, properties: { name: "line" } },
    feature("", [1, 1]), feature("invalid", [1, 91]), feature("invalid", [181, 1]), feature("invalid", ["12", 34]),
    feature("Origin", [0, 0], { osm_type: "R", osm_id: 7, url: "https://example.org" }),
    feature("Duplicate ID", [1, 2], { osm_type: "R", osm_id: 7 }),
    feature("Duplicate coordinates", [0, 0]),
    feature("Bad type", [2, 3], { osm_type: "../", osm_id: 3, url: "javascript:alert(1)" }),
    feature("Bad ID", [3, 4], { osm_type: "W", osm_id: -1 }),
    feature("Four", [4, 5]), feature("Five", [5, 6]), feature("Six", [6, 7]),
  ] }));
  const places = await searchMapPlaces("Origin", signal);
  assert.deepEqual(places.map(place => place.title), ["Origin", "Bad type", "Bad ID", "Four", "Five"]);
  assert.equal(places[0].url, "https://www.openstreetmap.org/relation/7");
  assert.equal(places[1].url, undefined);
  assert.equal(places[2].url, undefined);
});

test("no map results, rate limiting and outages use the encyclopedia without caching failed requests", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url.hostname);
    if (url.hostname === "en.wikipedia.org") return result([
      { title: "Mars", pageid: 1, coordinates: [{ lat: 1, lon: 2, globe: "mars" }] },
      { title: "Bad ID", pageid: -1, coordinates: [{ lat: 2, lon: 3 }] },
      { title: "Landmark", pageid: 2, coordinates: [{ lat: 3, lon: 4, globe: "earth" }] },
    ]);
    const query = url.searchParams.get("q");
    if (query === "Missing") return Response.json({ features: [] });
    if (query === "Timeout") throw new DOMException("timeout", "TimeoutError");
    if (query === "Outage") throw new TypeError("offline");
    if (calls.length > 8) return Response.json({ features: [feature("Recovered", [3, 4])] });
    return new Response("", { status: 429 });
  });
  for (const term of ["Missing", "Timeout", "Outage", "Throttled"]) {
    const places = await searchMapPlaces(term, signal);
    assert.deepEqual(places.map(({ provider, title }) => [provider, title]), [["wiki", "Landmark"]]);
    assert.equal(places[0].url, "https://en.wikipedia.org/?curid=2");
    assert.deepEqual(calls.slice(-2), ["photon.komoot.io", "en.wikipedia.org"]);
  }
  assert.equal((await searchMapPlaces("Throttled", signal))[0].title, "Recovered");
  assert.equal(calls.length, 9);
});

test("cancelling map search skips the encyclopedia and discards late responses", async t => {
  const controller = new AbortController();
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(url.hostname);
    controller.abort();
    return Response.json({ features: [feature("Point", [1, 2])] });
  });
  await assert.rejects(searchMapPlaces("Aborted", controller.signal), { name: "AbortError" });
  assert.equal((await searchMapPlaces("Aborted", signal))[0].title, "Point");
  assert.deepEqual(calls, ["photon.komoot.io", "photon.komoot.io"]);
});
