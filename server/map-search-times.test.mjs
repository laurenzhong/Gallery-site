import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { mapSearchTimes } from "./map-search-times.mjs";

test("private search task receives only missing camera times matched to visible published assets", async () => {
  const photo = (id, changes) => ({
    _type: "photo", _id: id, title: "not needed", image: { asset: { _ref: "image-" + id } }, ...changes,
  });
  const dataset = [
    photo("a"), photo("b", { date: "2026-05-02", geo: { visibility: "approximate" } }),
    photo("duplicate", { image: { asset: { _ref: "image-a" } } }), photo("missing"),
    photo("private", { geo: { visibility: "private" } }), photo("hidden", { isHidden: true }),
    photo("recent", { capturedLocal: "2026-05-02T06:00:00" }), photo("no-image", { image: null }),
  ];
  const read = async (query, params, perspective) => {
    assert.equal(perspective, "published");
    return (await evaluate(parse(query), { dataset, params })).get();
  };
  const capturedAt = "2026-05-02T12:10:59";
  const result = await mapSearchTimes(read, ({ assetId }) => assetId === "image-missing" ? undefined : capturedAt);
  assert.deepEqual(result.sort((a, b) => a.assetId.localeCompare(b.assetId)),
    ["image-a", "image-b"].map(assetId => ({ assetId, capturedAt })));
});
