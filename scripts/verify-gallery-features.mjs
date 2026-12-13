import assert from "node:assert/strict";
import { evaluate, parse } from "groq-js";
import { galleryFeatureKeys, galleryFeatureQuery } from "../src/lib/galleryFeatureQuery.ts";
import { galleryDefaults, resolveGalleryFeatures } from "../src/lib/galleryFeatures.ts";
import { initialGalleryFeature } from "../src/lib/galleryFeatureDefaults.ts";
import { cmsExhibitionsQuery } from "../src/lib/cmsQueries.ts";

// Use synthetic public documents to exercise the real Studio templates,
// GROQ projections and front-end adapter without credentials or CMS writes.
const { exhibitionProgram, lightClockSettings } = galleryDefaults;
const originals = new Map();
function remember(hash) {
  const prefix = hash.slice(0, 6);
  if (!originals.has(prefix) || hash.length === 40) originals.set(prefix, hash.padEnd(40, "0"));
}
for (const show of exhibitionProgram.editions) {
  remember(show.cover.split("/").pop().split("-")[0]);
  for (const chapter of show.chapters) chapter.frames.forEach(remember);
}
lightClockSettings.reel.forEach(remember);
galleryDefaults.atlasSettings.stations.forEach(station => remember(station.photo));
const photos = [...originals.values()].map(hash => ({ id: "photo-" + hash, hash }));
const ref = id => ({ _type: "reference", _ref: id });
const assets = photos.flatMap(({ hash, id }) => [
  { _id: id, _type: "photo", image: { asset: ref(hash) } },
  { _id: hash, _type: "sanity.imageAsset", sha1hash: hash, url: "https://cdn.sanity.io/images/test/production/" + hash + "-900x600.jpg" },
]);
const documents = Object.fromEntries(galleryFeatureKeys.map(key => [
  key, { _id: key, _type: key, ...initialGalleryFeature(key, photos) },
]));
const route = {
  _id: "route-entry", _type: "mapRoute", sourceRouteId: "maclehose-section-2",
  stops: [
    { _key: "other-marker", note: "Outside the story" },
    { _key: "sai-wan", localTitle: "Changed stop", time: "09:15", note: " Route note " },
  ],
};
const dataset = [...assets, ...Object.values(documents), route];
const read = async (keys, data = dataset) => {
  const value = await evaluate(parse(galleryFeatureQuery(keys)), { dataset: data });
  return resolveGalleryFeatures(await value.get());
};

const empty = await read(undefined, []);
assert.deepEqual(empty.exhibitionProgram.editions, []);
assert.equal(empty.lightClockSettings.cover, "");
assert.deepEqual(await read(undefined, assets), {
  ...galleryDefaults, atlasSettings: { ...galleryDefaults.atlasSettings, trailAvailable: false, trailCover: undefined },
});
const initial = await read();
assert.deepEqual(initial.exhibitionProgram.editions.map(show => show.chapters.flatMap(c => c.frames).length), [12, 11, 11, 10, 10]);
assert.deepEqual(initial.lightClockSettings.reel, lightClockSettings.reel);
assert.equal(initial.lightClockSettings.opening, lightClockSettings.opening);

const map = documents.atlasSettings;
assert.equal(initial.atlasSettings.stations[1].localTitle, "Changed stop");
assert.equal(initial.atlasSettings.stations[1].time, "09:15");
assert.equal(initial.atlasSettings.stations[1].routeNote, "Route note");
assert.equal(initial.atlasSettings.stations[1].note, map.stations[1].note);
assert.equal(initial.atlasSettings.stations[0].routeNote, undefined);
assert.equal(initial.atlasSettings.trailAvailable, true);
map.stations.reverse();
map.stations[0].note = "Last chapter";
map.areas.reverse();
map.areas[0].label = "Summits";
map.showStats = false;
route.isVisible = false;
const atlas = (await read(["atlasSettings"])).atlasSettings;
assert.equal(atlas.trailAvailable, false);
assert.equal(atlas.stations[1].routeNote, undefined);
assert.equal(atlas.stations[1].time, undefined);
assert.equal(atlas.stations[5].note, "Last chapter");
assert.equal(atlas.areas[0].label, "Summits");
assert.equal(atlas.areas.length, 7);
assert.equal(atlas.showStats, false);
const program = documents.exhibitionProgram;
program.showOnHome = false;
program.editions.reverse();
program.editions[0].isHidden = true;
const next = program.editions[1];
next.title = "Test edition";
const [one, two, three] = next.chapters[1].frames;
const photo = link => assets.find(p => p._id === link._ref);
photo(one).isHidden = true;
photo(two).category = ref("hidden-category");
dataset.push({ _type: "category", _id: "hidden-category", isVisible: false });
next.chapters[1].frames = [one, two, ref("missing"), three, three];
route.isVisible = true;
route.stops[1].photos = next.chapters[1].frames;
const story = (await read(["atlasSettings"])).atlasSettings;
assert.deepEqual(story.stations[1].extraPhotos, [photo(three).image.asset._ref]);
route.photoSelection = "gps";
assert.deepEqual((await read(["atlasSettings"])).atlasSettings.stations[1].extraPhotos, []);
route.photoSelection = "manual";
route.stops[1].photos = [];
assert.deepEqual((await read(["atlasSettings"])).atlasSettings.stations[1].extraPhotos, []);
documents.yearbookSettings.months = [{ month: "2026-01", main: three, other: one }];
Object.assign(documents.archiveSettings, { density: 5, palette: ["#1199aa", "#1199AA", "#bb7700"] });
Object.assign(documents.lightClockSettings, { opening: one, reel: [three, two], showNear: false });

const adjusted = await read();
assert.equal(adjusted.exhibitionProgram.showOnHome, false);
assert.equal(adjusted.exhibitionProgram.editions.length, 4);
const lead = adjusted.exhibitionProgram.editions[0];
assert.equal(lead.title, next.title);
assert.equal(lead.id, next.id);
assert.deepEqual(lead.chapters[1].frames, [photo(three).image.asset._ref]);
assert.deepEqual(adjusted.yearbookSettings.months, [{ month: "2026-01", main: photo(three).image.asset._ref, other: undefined }]);
assert.deepEqual(adjusted.archiveSettings.palette, ["#1199aa", "#bb7700"]);
assert.equal(adjusted.archiveSettings.density, 5);
assert.equal(adjusted.lightClockSettings.opening, undefined);
assert.deepEqual(adjusted.lightClockSettings.reel, [photo(three).image.asset._ref]);
assert.equal(adjusted.lightClockSettings.showNear, false);
assert.deepEqual((await read(["archiveSettings"])).exhibitionProgram, galleryDefaults.exhibitionProgram);
for (const edition of program.editions) edition.isHidden = true;
assert.deepEqual((await read()).exhibitionProgram.editions, []);
assert.equal(resolveGalleryFeatures({ archiveSettings: { density: 9, palette: ["red"] } }).archiveSettings.density, 3);
assert.equal(resolveGalleryFeatures({ archiveSettings: { palette: ["red"] } }).archiveSettings.palette, undefined);

// The index needs one public sharing image, without the entire photo list.
const indexData = [
  { _id: "siteSettings-main", _type: "siteSettings", aboutName: "Gallery", heroPhoto: ref("site") },
  { _id: "pageContent-home", _type: "pageContent", pageKey: "home", heroPhoto: ref("page") },
  { _id: "category", _type: "category", isVisible: false },
  ...["page", "site", "other"].flatMap(id => [
    { _id: id, _type: "photo", title: id, sourceFilename: id + ".jpg", image: { asset: ref(id + "-image") } },
    { _id: id + "-image", _type: "sanity.imageAsset", url: "https://cdn.sanity.io/" + id + ".jpg" },
  ]),
];
const index = async (readPages = true) => (await evaluate(parse(cmsExhibitionsQuery(readPages)), { dataset: indexData })).get();
const published = await index();
assert.equal(published.settings.aboutName, "Gallery");
assert.equal(published.hero.id, "page");
assert.equal((await index(false)).hero.id, "site");
indexData.find(row => row._id === "page").isHidden = true;
assert.equal((await index()).hero.id, "site");
indexData.find(row => row._id === "site").category = ref("category");
assert.equal((await index()).hero.id, "other");
indexData.find(row => row._id === "other").isHidden = true;
assert.equal((await index()).hero, null);
console.log("Gallery CMS passed: defaults, visible photos, order, hidden shows, missing references, palette and clock.");
