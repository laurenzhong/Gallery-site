import assert from "node:assert/strict";
import test from "node:test";
import { evaluate, parse } from "groq-js";
import { cmsJournalQuery, cmsStoriesQuery, cmsStoryDetailQuery, sanityReadQueryUrl } from "./cmsQueries.ts";
import { coverPosition, imageHotspot } from "./photoFocus.ts";
import { journalCoverSizes } from "./photoSizes.ts";

test("the 4:3 index and Studio preview centre the subject within the available crop", () => {
  const crop = (x, y, w = 400, h = 600) => coverPosition({ x, y }, w, h, 4 / 3);
  assert.equal(crop(0.5, 0.64), "50% 78%");
  assert.equal(crop(0, 1), "50% 100%");
  assert.equal(crop(0.4, 0.5, 800, 300), "30% 50%");
  assert.equal(crop(0.9, 0.3, 800, 300), "100% 50%");
  assert.equal(crop(0.1, 0.8, 400, 300), "50% 50%");
  assert.equal(coverPosition({ x: 0.4, y: 0.64 }, 400, 600), "40% 64%");
  assert.equal(coverPosition(null, 400, 600), undefined);
  for (const x of [-1, 2, "0.1", undefined, null, Infinity, NaN]) assert.equal(crop(x, 0.5), undefined);
  const hotspot = imageHotspot({ x: 0, y: 1 });
  assert.ok(hotspot.width > 0 && hotspot.x - hotspot.width / 2 >= 0);
  assert.ok(hotspot.height > 0 && hotspot.y + hotspot.height / 2 <= 1);
});

test("the index accounts for the two mobile columns, desktop gutters and wide photographs", () => {
  const portrait = journalCoverSizes({ width: 400, height: 600 }, "grid");
  assert.match(portrait, /100vw - 46px\) \* 0\.5/);
  assert.match(portrait, /48px\) \* 0\.33333/);
  assert.match(journalCoverSizes({ width: 800, height: 300 }, "grid"), /46px\) \* 1\)/);
});

test("Journal, the separate read fallback and story detail expose only the visible cover's point", async () => {
  const ref = _ref => ({ _ref, _type: "reference" });
  const point = { x: 0.33, y: 0.78 };
  const photo = { _type: "photo", _id: "frame", title: "Coast", image: {
    asset: ref("asset"), hotspot: imageHotspot(point),
  } };
  const dataset = [
    { _id: "asset", _type: "sanity.imageAsset", url: "https://cdn.sanity.io/frame.jpg" },
    photo,
    { _type: "story", _id: "story", title: "Harbour", coverPhoto: ref("frame"), relatedPhotos: [ref("frame")] },
  ];
  const read = async query => (await evaluate(parse(query), { dataset, params: { match: "story" } })).get();
  const journal = cmsJournalQuery(true);
  assert.ok(sanityReadQueryUrl("zj2ik922", "production", journal).length < 8192);
  for (const query of [journal, cmsStoriesQuery, cmsStoryDetailQuery("id")]) {
    const data = await read(query);
    const [entry] = data.stories ?? data;
    assert.deepEqual(entry.coverPhoto.hotspot, point);
    assert.equal(entry.relatedPhotos[0].hotspot, undefined);
  }
  delete photo.image.hotspot;
  assert.equal((await read(journal)).stories[0].coverPhoto.hotspot, undefined);
  photo.isHidden = true;
  assert.deepEqual((await read(journal)).stories, []);
});
