import { strict as assert } from "node:assert";
import { test } from "node:test";
import { evaluate, parse } from "groq-js";
import { checkSanityStatus, sanityStatusUrl } from "./sanity-status.mjs";

const config = { projectId: "gallery", dataset: "production" };
const ref = _ref => ({ _type: "reference", _ref });
function fixture() {
  return {
    category: { _type: "category", _id: "public" },
    page: { _type: "pageContent", _id: "pageContent-home", pageKey: "home", heroPhoto: ref("photo") },
    site: { _type: "siteSettings", _id: "siteSettings-main" },
    photo: { _type: "photo", _id: "photo", title: "Sunrise", category: ref("public"), image: { asset: ref("image") } },
    image: { _type: "sanity.imageAsset", _id: "image", url: "https://cdn.sanity.io/images/gallery/production/sunrise.jpg",
      originalFilename: "Sunrise.jpg", metadata: { dimensions: { width: 1200, height: 800 } } },
    flag: { _type: "photo", _id: "flag", title: "Lake", isHero: true, image: { asset: ref("lake") } },
    lake: { _type: "sanity.imageAsset", _id: "lake", url: "https://cdn.sanity.io/images/gallery/production/lake.jpg",
      originalFilename: "Lake.jpg", metadata: { dimensions: { width: 800, height: 1200 } } },
    copy: { _type: "siteCopy", _id: "copy" },
    homeLayout: { _type: "pageLayout", _id: "home" },
    balconyLayout: { _type: "pageLayout", _id: "balcony" },
  };
}

async function inspect(docs, mode) {
  const options = { ...config, mode };
  const url = sanityStatusUrl(options);
  const query = parse(url.searchParams.get("query"));
  const snapshot = await (await evaluate(query, { dataset: Object.values(docs) })).get();
  return checkSanityStatus(snapshot, options);
}

test("the published homepage can supply the hero without a Site Settings fallback", async () => {
  const url = sanityStatusUrl(config);
  assert.equal(url.hostname, "gallery.api.sanity.io");
  assert.equal(url.searchParams.get("perspective"), "published");
  const docs = fixture();
  const result = await inspect(docs);
  assert.deepEqual(result.issues, []);
  assert.equal(result.counts.siteHeroCount, 0);
  assert.match(result.warnings[0], /optional fallback/);
  docs.site.heroPhoto = ref("flag");
  const withBoth = await inspect(docs, "published");
  assert.deepEqual(withBoth.issues, []);
  assert.deepEqual(withBoth.warnings, []);
});

test("stable mode and pages without a hero require a visible Site Settings hero", async () => {
  const docs = fixture();
  assert.match((await inspect(docs, "stable")).issues.join(), /Site Settings/);
  docs.site.heroPhoto = ref("flag");
  assert.deepEqual((await inspect(docs, "stable")).issues, []);
  delete docs.page.heroPhoto;
  assert.deepEqual((await inspect(docs)).issues, []);
  delete docs.site.heroPhoto;
  assert.match((await inspect(docs)).issues.join(), /Site Settings/);
  docs.site.heroPhoto = ref("photo");
  docs.photo.isHidden = true;
  assert.match((await inspect(docs, "stable")).issues.join(), /Site Settings/);
});

test("a broken page reference cannot pass by falling back to another photo", async () => {
  for (const invalidate of [
    docs => { docs.page.heroPhoto = ref("missing"); },
    docs => { docs.photo.isHidden = true; },
    docs => { docs.category.isVisible = false; },
    docs => { docs.photo.category = ref("deleted"); },
    docs => { docs.photo.title = " "; },
    docs => { delete docs.image.originalFilename; },
    docs => { docs.photo.image.asset = ref("missing"); },
    docs => { docs.image._type = "sanity.fileAsset"; },
    docs => { docs.image.url = ""; },
    docs => { delete docs.image.metadata; },
    docs => { docs.image.metadata.dimensions.height = 0; },
  ]) {
    const docs = fixture();
    docs.site.heroPhoto = ref("flag");
    invalidate(docs);
    assert.match((await inspect(docs)).issues.join(), /pageContent-home/, String(invalidate));
  }
});

test("an invalid configured fallback or isHero flag is still an error", async () => {
  const docs = fixture();
  docs.site.heroPhoto = ref("missing");
  assert.match((await inspect(docs)).issues.join(), /Site Settings/);
  docs.site.heroPhoto = ref("flag");
  docs.flag.isHidden = true;
  const { issues } = await inspect(docs);
  assert.match(issues.join(), /Site Settings/);
  assert.match(issues.join(), /isHero/);
  docs.flag.isHidden = false;
  docs.otherSite = { ...docs.site, _id: "other-site" };
  assert.match((await inspect(docs)).issues.join(), /exactly 1 Site Settings/);
});

test("all original count checks still apply with a valid page override", async () => {
  const docs = fixture();
  delete docs.category;
  delete docs.photo.category;
  delete docs.site;
  delete docs.copy;
  delete docs.balconyLayout;
  delete docs.flag.image;
  docs.photo.isHero = true;
  const { issues } = await inspect(docs);
  for (const expected of [/categories/, /upload/, /site settings/, /site copy/, /layouts/, /exactly 1 homepage hero/]) {
    assert.match(issues.join(), expected);
  }
  delete docs.photo;
  delete docs.flag;
  assert.match((await inspect(docs)).issues.join(), /No photos/);
});
