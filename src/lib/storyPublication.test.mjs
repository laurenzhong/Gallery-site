import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { build } from "esbuild";
import { parse, evaluate } from "groq-js";
import {
  cmsAboutPhotosQuery, cmsCatalogQuery, cmsHomePublicationQuery, cmsJournalQuery, cmsPlacementQueryFields,
  cmsSinglePhotoUsageQuery, sanityReadQueryUrl,
} from "./cmsQueries.ts";
import { storyPublicationFields, storyPublicationQuery, storyPublicationRows } from "./storyPublication.ts";
import { compareStories } from "./storyVisibility.ts";
import { findPublishedStory, photoRecordsById, photoPath, photoRouteIndex } from "./routes.ts";

const ref = _ref => ({ _type: "reference", _ref });
function photo(letter, settings = {}) {
  const hash = letter.repeat(40);
  const asset = "image-" + hash + "-400x300-jpg";
  return [
    { _id: asset, _type: "sanity.imageAsset", url: "https://example.invalid/" + letter + ".jpg", originalFilename: "shared.jpg" },
    { _id: "photo-import-" + asset, _type: "photo", title: letter, camera: "Camera " + letter,
      image: { asset: ref(asset) }, sourceFilename: "shared.jpg", slug: { current: "shared-" + hash }, ...settings },
  ];
}
const A = photo("a"), B = photo("b"), C = photo("c", {isHidden: true}), D = photo("d", {category: ref("private")});
const a = A[1]._id, b = B[1]._id;
const story = (_id, coverId, fields = {}) => ({
  _id, _type: "story", title: _id, slug: {current: _id}, coverPhoto: coverId ? ref(coverId) : undefined, ...fields,
});
const dataset = [
  ...A, ...B, ...C, ...D,
  {_id:"private", _type:"category", isVisible:false},
  {_id:"pageContent-home", _type:"pageContent", pageKey:"home", heroPhoto:ref(a)},
  story("ordinary", a, { orderRank:"0|aaa:" }),
  story("pinned", b, { isPinned:true, pinOrder:1, independent:true, orderRank:"0|zzz:" }),
  story("not-placed", b),
  story("scheduled", b, {independent:true, publishedAt:"2099-01-01T00:00:00Z"}),
  story("hidden", b, {independent:true, isHidden:true}),
  story("private-photo", C[1]._id, {independent:true}),
  story("private-category", D[1]._id, {independent:true}),
  story("missing-cover", undefined, {independent:true}),
  story("missing-title", b, {independent:true,title:""}),
];
async function read(query, params = {}) {
  return (await evaluate(parse(query), {dataset,params})).get();
}

// Run the actual app adapters and server-rendered views with in-memory GROQ.
// Inject a local read function so the server detail loader cannot use the network.
const { outputFiles: [compiled] } = await build({
  stdin: { contents: `
    export { validateGalleryContent, adaptCatalog } from "./galleryContent.ts";
    export { readingMarkup, storyMarkup, loadStoryDocument } from "../readingDocument.tsx";`, resolveDir: import.meta.dirname },
  bundle: true, write: false, platform: "node", format: "cjs", target: "es2022", jsx: "automatic", loader: {".css":"empty"},
  define: { "import.meta.env": JSON.stringify({PROD:true,VITE_SANITY_PROJECT_ID:"example"}) },
});
const mod = { exports:{} };
Function("module","exports","require","fetch",compiled.text)(mod,mod.exports,createRequire(import.meta.url),async input => {
  const params = new URL(input).searchParams;
  const result = await read(params.get("query"), {match:JSON.parse(params.get("$match"))});
  return Response.json({result});
});
const { validateGalleryContent, adaptCatalog, readingMarkup, storyMarkup, loadStoryDocument } = mod.exports;

test("same-name photographs keep their own metadata, stories and canonical URLs", async () => {
  const docs = await read(cmsJournalQuery(true));
  const {photos,photoStories,photoMeta} = validateGalleryContent(docs);
  assert.equal(photoMeta[a].camera,"Camera a");
  assert.equal(photoMeta[b].camera,"Camera b");
  assert.equal(photoStories[a][0].slug,"ordinary");
  assert.deepEqual(photoStories[b].map(s=>s.slug),["pinned"]);
  assert.equal(findPublishedStory(photos,photoStories,"pinned").photo.id,b);
  assert.equal(findPublishedStory(photos,photoStories,"shared"),undefined);
  assert.notEqual(photoPath(photos[0]),photoPath(photos[1]));
  assert.equal(Object.keys(photoRecordsById(photos,{"shared.jpg":"ambiguous"})).length,0);
  assert.equal(photoRecordsById(photos.slice(0,1),{"shared.jpg":"legacy"})[a],"legacy");
});

test("old shared-photo links keep their canonical path while IDs disambiguate history and stories", () => {
  const first = {id:"legacy-one",filename:"FRAME.JPG",slug:"old-first",src:"/frame.jpg"};
  const second = {...first,id:"legacy-two",slug:"old-second"};
  const photos = [first,second];
  const stories = { "legacy-one":[{slug:"first-story"}], "legacy-two":[{slug:"second-story"}] };
  assert.equal(photoPath(first),"/photos/frame");
  assert.equal(photoPath(second),photoPath(first));
  assert.equal(photoRouteIndex(photos,"frame"),0);
  assert.equal(photoRouteIndex(photos,"frame",second.id),1);
  assert.equal(photoRouteIndex(photos,"old-second"),1);
  assert.equal(findPublishedStory(photos,stories,"second-story").photo.id,second.id);
  assert.equal(findPublishedStory(photos,stories,second.id).story.slug,"second-story");
  assert.equal(findPublishedStory(photos,stories,"frame"),undefined);
  assert.equal(findPublishedStory(photos,{ "FRAME.JPG":stories["legacy-two"] },"second-story"),undefined);
  assert.equal(findPublishedStory([second],{ "FRAME.JPG":stories["legacy-two"] },"second-story").photo.id,second.id);
});

test("the Studio, sitemap, journal, homepage, archive, map and story detail agree on independent publication", async () => {
  const snapshot = await read(storyPublicationQuery);
  const rows = storyPublicationRows(snapshot);
  assert.deepEqual(rows.filter(r => r.visible).map(r => [r.id, r.position, r.isPinned]),
    [["pinned", 1, true], ["ordinary", 2, false]]);
  assert.ok(rows.every(r => r.visible || r.position === null));
  const states = Object.fromEntries(rows.map(row=>[row.id,row.status]));
  assert.deepEqual(states, {ordinary:"visible", pinned:"visible", "not-placed":"unplaced",scheduled:"scheduled",
    hidden:"hidden","private-photo":"unavailableCover","private-category":"unavailableCover","missing-cover":"missingCover","missing-title":"missingTitle"});
  const sitemap = await read(`{${cmsPlacementQueryFields},"stories":${storyPublicationFields}}`);
  assert.deepEqual(storyPublicationRows(sitemap).filter(r=>r.visible).map(r=>r.id).sort(),["ordinary","pinned"]);
  assert.deepEqual(storyPublicationRows(snapshot,false).filter(r=>r.visible).map(r=>r.id),["pinned"]);
  const home = await read(cmsHomePublicationQuery);
  const index = validateGalleryContent({ photos:home.photos, stories:home.notes.stories, pageContent:home.publication.pages,
    homepageLayout:home.homepageLayout, photobalconyLayout:null, siteSettings:null });
  assert.deepEqual(Object.keys(index.photoStories).sort(),[a,b]);
  const about = await read(cmsAboutPhotosQuery([b],true));
  assert.equal(about.stories.find(s=>s.id==="pinned").independent,true);
  const usage = await read(cmsSinglePhotoUsageQuery,{id:b});
  assert.equal(usage.stories.find(s=>s.title==="pinned").independent,true);
  for (const kind of ["archive","map"]) {
    const query = cmsCatalogQuery(kind,true);
    assert.ok(sanityReadQueryUrl("example","production",query).length < 8192);
    const catalog = adaptCatalog(kind,await read(query));
    assert.deepEqual(catalog.storyCoverIds.sort(),[a,b]);
  }
  const detail = await loadStoryDocument("pinned");
  assert.equal(detail.photos[0].id,b);
  assert.match(storyMarkup(detail,"pinned"),/pinned/);
  assert.equal(await loadStoryDocument("not-placed"),undefined);
  assert.equal(await loadStoryDocument("scheduled"),undefined);
  assert.equal(await loadStoryDocument("private-photo"),undefined);
});

test("pinned stories sort first in the index and full text, then priority and manual rank", async () => {
  const docs = await read(cmsJournalQuery(true));
  for (const full of [false,true]) {
    const html = readingMarkup(docs, full);
    assert.ok(html.includes("pinned") && html.indexOf("pinned") < html.indexOf("ordinary"));
    assert.doesNotMatch(html,/not-placed|scheduled|private-category/);
  }
  const items = [
    {orderRank:"a"}, {isPinned:true,pinOrder:2,orderRank:"c"}, {isPinned:true,pinOrder:1,orderRank:"z"},
    {isPinned:true,pinOrder:2,orderRank:"b"}, {isPinned:false,orderRank:"d"},
  ];
  assert.deepEqual(items.sort(compareStories).map(s=>s.orderRank),["z","b","c","a","d"]);
});
