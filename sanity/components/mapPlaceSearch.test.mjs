import assert from "node:assert/strict";
import test from "node:test";
import { searchPlaces } from "./mapPlaceSearch.ts";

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
