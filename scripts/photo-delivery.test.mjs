import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderPhotographyEntry } from "./render-photography-entry.mjs";
import { galleryImageBase } from "../src/lib/galleryImagePaths.ts";
import { retryPublishedPrint } from "../src/lib/printFallback.ts";
import { homePrintPath, printPath, sharedHomeFormats } from "../src/lib/publishedPrints.ts";
import { balconyGridSizes, balconyHeroSizes, featureCardSizes, journalCoverSizes, squareRailSizes, storyCoverSizes } from "../src/lib/photoSizes.ts";

// Supply the build-time image indexes to this isolated Node test process.
const asset = "abcd-4032x6048.jpg";
const small = "dabc-1024x768.jpg";
globalThis.__GALLERY_IMAGE_CDN__ = true;
globalThis.__GALLERY_IMAGE_RELEASE__ = true;
globalThis.__PUBLISHED_PRINTS__ = {
  [asset]: [160, 320, 480, 640, 960, 1400, 1920, 2340],
  [small]: [160, 320, 480, 640, 960, 1024],
};
globalThis.__ARCHIVE_AVIFS__ = { [asset]: [480, 640, 960, 1400] };
const webp = "assets/prints-v1/" + asset + "/768.abcdef012345.webp";
globalThis.__ARCHIVE_GRID_WEBPS__ = { [asset]: [
  { width: 768, path: webp },
  { width: 1120, path: webp.replace("768.", "1120.") },
  { width: 960, path: webp.replace("768.", "960.") },
] };
globalThis.__PRINT_AVIFS__ = { [asset]: [1200, 1400, 1600, 1920] };
const { archiveImageSrcSet, coverPrints, galleryAssetBase, galleryDisplayQuery, homeFormatSrcSet, loadedLightboxImages, loadedThumbnailPrints, readingImageSrcSet } = await import("../src/lib/imageUrl.ts");
const src = galleryAssetBase + asset;
const entries = value => value.split(", ").map(entry => entry.split("/").at(-1));

test("the exhibition placeholder follows only the first visible cover and its verified release file", async t => {
  const { exhibitionPreviewStyle } = await import("./exhibition-preview.ts");
  const { galleryDefaults } = await import("../src/lib/galleryFeatures.ts");
  const [first, next] = galleryDefaults.exhibitionProgram.editions;
  const name = first.cover.split("/").pop();
  const hash = name.split("-")[0];
  const path = printPath(name, 160);
  const bytes = Buffer.from("preview");
  const files = { [path]: createHash("sha256").update(bytes).digest("hex") };
  const request = t.mock.method(globalThis, "fetch", async () => new Response(bytes));
  const published = { exhibitionProgram: null, availableCovers: [hash] };
  const style = await exhibitionPreviewStyle(published, files);
  assert.equal(request.mock.calls[0].arguments[0], galleryImageBase + path);
  assert.ok(style.includes(`[data-print="${name}"]`));
  assert.ok(style.includes("data:image/webp;base64," + bytes.toString("base64")));

  const edition = { ...next, chapters: [{ title: "New", frames: [hash] }] };
  for (const documents of [
    {}, { ...published, availableCovers: [] },
    { exhibitionProgram: { editions: [edition] } },
    { exhibitionProgram: { editions: [{ ...edition, cover: first.cover }], showOnHome: false } },
    { exhibitionProgram: { editions: [{ ...edition, cover: first.cover, isHidden: true }] } },
  ]) assert.equal(await exhibitionPreviewStyle(documents, files), "");
  assert.equal(request.mock.callCount(), 1);

  const warn = t.mock.method(console, "warn", () => {});
  const unavailable = [];
  assert.equal(await exhibitionPreviewStyle(published, { [path]: "0".repeat(64) }, asset => unavailable.push(asset)), "");
  request.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  assert.equal(await exhibitionPreviewStyle(published, files, asset => unavailable.push(asset)), "");
  assert.deepEqual(unavailable, [name, name]);
  assert.equal(warn.mock.callCount(), 2);
});

test("the home document shares each embedded preview once and omits unpublished previews", () => {
  const shell = '<html><head></head><body><div><!--photography-cover--></div></body></html>';
  const config = { fonts: "", assetBase: galleryAssetBase, printPreviews: { [asset]: "Y2FyZA==", [small]: "aGlkZGVu" } };
  const renderer = {
    photographySections: () => [],
    homeSectionFrames: () => [],
    photographyGallery: () => '<picture><source type="image/avif" data-home-avif="card.avif 960w"><img data-home-src="card.jpg" data-home-srcset="card.jpg 960w" sizes="100vw"></picture>',
  };
  const html = renderPhotographyEntry(shell, config, { homePage: {}, printSections: [{ assets: [src] }] }, renderer, "");
  assert.equal(html.match(/data:image\/avif;base64,Y2FyZA==/g)?.length, 1);
  assert.match(html, /\.feature-card/);
  assert.doesNotMatch(html, /aGlkZGVu/);
  assert.match(html, /<noscript><img src="card.jpg"><\/noscript>/);
});

test("exhibition covers only advertise complete AVIF sets with a separate WebP/JPEG fallback", () => {
  const { avif, fallback } = coverPrints(src);
  assert.deepEqual(entries(avif), ["480.avif 480w", "640.avif 640w", "960.avif 960w", "1400.avif 1400w", "1920.q75.avif 1920w"]);
  assert.deepEqual(entries(fallback), ["480.webp 480w", "640.webp 640w", "960.jpg 960w", "1400.jpg 1400w", "1920.jpg 1920w"]);
  assert.equal(coverPrints(galleryAssetBase + small).avif, undefined);
  assert.equal(entries(coverPrints(galleryAssetBase + small).fallback).at(-1), "1024.jpg 1024w");
  assert.equal(coverPrints(src + "?rect=0,0,12,34"), undefined);
  assert.equal(coverPrints("/local.jpg"), undefined);
});

test("a corrupt AVIF retries the published picture fallback before the image proxy", async t => {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM('<picture><source type="image/avif" data-print-avif><img></picture>');
  globalThis.HTMLImageElement = window.HTMLImageElement;
  t.after(() => { delete globalThis.HTMLImageElement; window.close(); });
  const source = window.document.querySelector("source");
  const target = window.document.querySelector("img");
  const { avif, fallback } = coverPrints(src);
  source.srcset = avif;
  target.srcset = fallback;
  const selected = set => set.split(", ").at(-1).split(" ")[0];
  let current = selected(avif);
  Object.defineProperty(target, "currentSrc", { get: () => current });
  const event = { target, stopImmediatePropagation() {} };
  retryPublishedPrint(event, galleryImageBase);
  assert.equal(source.hasAttribute("srcset"), false);
  assert.equal(target.srcset, fallback);
  current = selected(fallback);
  retryPublishedPrint(event, galleryImageBase);
  assert.equal(target.srcset, "");
  assert.equal(target.getAttribute("src"), `/gallery-media/${asset}?w=1920&q=90&auto=format&fit=max`);
});

test("Archive supplies each width once and keeps the extra WebPs on the justified grid only", () => {
  const compact = ["320.webp 320w", "480.avif 480w", "640.avif 640w", "960.avif 960w", "1400.avif 1400w"];
  assert.deepEqual(entries(archiveImageSrcSet(src, false)), compact);
  assert.deepEqual(entries(archiveImageSrcSet(src)), [...compact.slice(0, 3), "768.abcdef012345.webp 768w",
    compact[3], "1120.abcdef012345.webp 1120w", compact[4], "1920.jpg 1920w"]);
  assert.equal(archiveImageSrcSet("/local.jpg"), undefined);
  assert.doesNotMatch(archiveImageSrcSet(src + "?rect=0,0,40,30"), /prints-v1/);
  assert.equal(entries(archiveImageSrcSet(galleryAssetBase + small)).at(-1), "1024.jpg 1024w");
});

test("home and archive addresses converge only with identical checksums for a listed AVIF", () => {
  const print = { width: 960, hash: "abcdef012345" };
  const original = { [asset]: [480, print] };
  const a = homePrintPath(asset, print);
  const b = printPath(asset, 960, "avif");
  const hash = "c".repeat(64);
  const same = { [a]: hash, [b]: hash };
  assert.deepEqual(sharedHomeFormats(original, same, { [asset]: [960] }), { [asset]: [480, 960] });
  assert.equal(original[asset][1], print);
  assert.deepEqual(sharedHomeFormats(original, same, {}), original);
  for (const files of [{}, { [a]: hash }, { [a]: hash, [b]: hash.slice(0, 63) + "a" }]) {
    assert.deepEqual(sharedHomeFormats(original, files, { [asset]: [960] }), original);
  }
});

test("a failed hashed Archive WebP retries at its original width and quality", async t => {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM("<img>", { url: "https://example.org" });
  globalThis.HTMLImageElement = window.HTMLImageElement;
  t.after(() => { delete globalThis.HTMLImageElement; window.close(); });
  const target = window.document.querySelector("img");
  for (const [filename, expected] of [["768.abcdef012345.webp", 90], ["320.webp", 84], ["768.invalid.webp", null]]) {
    const url = galleryImageBase + "assets/prints-v1/" + asset + "/" + filename;
    target.src = url;
    target.srcset = url + " 1x";
    let intercepted = false;
    retryPublishedPrint({ target, stopImmediatePropagation() { intercepted = true; } }, galleryImageBase);
    assert.equal(intercepted, expected !== null);
    assert.equal(target.srcset, expected ? "" : url + " 1x");
    assert.equal(target.getAttribute("src"), expected
      ? `/gallery-media/${asset}?w=${filename.split(".")[0]}&q=${expected}&auto=format&fit=max` : url);
  }
});

test("only verified detail AVIFs qualify as full lightbox images, and crops never borrow grid prints", () => {
  const grid = galleryImageBase + webp;
  const standard = galleryImageBase + printPath(asset, 960, "avif");
  const detail = galleryImageBase + "assets/prints-v1/" + asset + "/1600.q75.avif";
  const origin = "https://example.org";
  const loaded = [grid, standard, detail, grid, grid.replace("abcdef", "123456"), detail.replace("1600.", "1100.")];
  const available = loadedLightboxImages(src + galleryDisplayQuery, loaded, origin);
  assert.deepEqual(available.filter(item => item.detailAvif).map(item => item.src), [detail]);
  assert.deepEqual(available.filter(item => item.width === 768).map(item => item.src), [grid]);
  assert.equal(available.find(item => item.src === grid).quality, 0);
  assert.deepEqual(loadedLightboxImages(src + "?rect=0,0,40,30", loaded, origin), []);
  assert.deepEqual(loadedLightboxImages(galleryAssetBase + small, loaded, origin), []);
  assert.deepEqual(loadedThumbnailPrints(loaded).get(asset), { src: grid, width: 768 });
  assert.equal(loadedThumbnailPrints([grid.replace("abcdef", "123456"), detail, standard + "?foo"]).size, 0);
});

test("feature cards can use a verified intermediate print without changing the other home photos", () => {
  const formats = { [asset]: [960, { width: 1400, hash: "cafe" }] };
  const regular = homeFormatSrcSet(src, formats);
  const card = homeFormatSrcSet(src, formats, 1200);
  assert.match(card, /1200\.q75\.avif 1200w/);
  assert.doesNotMatch(regular, /1200w/);
  assert.equal(homeFormatSrcSet(src, formats, 1400), regular);
  assert.equal(homeFormatSrcSet(src, formats, 1100), regular);
  assert.equal(homeFormatSrcSet(src, formats, 2400), regular);
});

test("reading pages share the 1920 URL, keep the original 2340 print and avoid duplicate widths", () => {
  const list = entries(readingImageSrcSet(src, "journal"));
  const detail = entries(readingImageSrcSet(src + galleryDisplayQuery, "story"));
  assert.deepEqual(list, ["480.avif 480w", "640.avif 640w", "960.avif 960w", "1400.avif 1400w",
    "1920.q75.avif 1920w", "2340.jpg 2340w"]);
  assert.deepEqual(detail, ["1200.q75.avif 1200w", "1600.q75.avif 1600w", list[4]]);
});

test("small originals and missing variants retain a full-size print without inventing AVIF URLs", () => {
  assert.deepEqual(entries(readingImageSrcSet(galleryAssetBase + small, "story")), ["1024.jpg 1024w"]);
  const list = entries(readingImageSrcSet(galleryAssetBase + small, "journal"));
  assert.equal(list.at(-1), "1024.jpg 1024w");
  assert.ok(list.every(file => !file.includes(".avif")));
  for (const url of [src + "?rect=0,0,300,200", galleryAssetBase + "1234-800x600.jpg", "/local.jpg"]) {
    assert.equal(readingImageSrcSet(url, "story"), undefined);
  }
});

test("mobile crops account for image height and the desktop card count", () => {
  const photo = { width: 6000, height: 4000 };
  assert.match(balconyGridSizes(photo, false), /100vw, 75vw \* 1\.5/);
  assert.match(balconyGridSizes(photo, true), /100vw, 56\.25vw \* 1\.5/);
  assert.match(squareRailSizes(photo), /265px, 257px \* 1\.5/);
  assert.match(featureCardSizes(photo, 2), /max\(50vw,/);
  assert.match(featureCardSizes(photo, 1), /max\(100vw,/);
  assert.notEqual(journalCoverSizes(photo, "left"), journalCoverSizes(photo, "right"));
  assert.doesNotMatch(storyCoverSizes({ width: 0, height: 0 }), /NaN|Infinity/);
});

test("balcony hero crops keep the viewport width and allow rounding only on the mobile height", () => {
  const sizes = balconyHeroSizes({ width: 6000, height: 4000 });
  assert.match(sizes, /max\(100vw, calc\(max\(430px, 86vw\) \* 0\.99\) \* 1\.5\)/);
  assert.match(sizes, /max\(100vw, clamp\(560px, 52\.8vw, 760px\) \* 1\.5\)/);
  assert.doesNotMatch(balconyHeroSizes({ width: 1, height: 0 }), /NaN|Infinity|0\.99/);
});
