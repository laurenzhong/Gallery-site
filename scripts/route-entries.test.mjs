import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import { atlasDefaults } from "../src/lib/atlasSettings.ts";

const station = atlasDefaults.stations[2];
const src = "https://cdn.sanity.io/images/project/public/" + station.photo + "-400x600.jpg";
const geometry = {
  path: "0,0 12,16",
  stops: atlasDefaults.stations.map((_, i) => ({
    xy: [i, i], km: "7.71", elevation: 10, preview: { src, url: "/320.webp" },
  })),
};
const script = buildSync({
  entryPoints: ["src/fieldNoteEntry.ts"], format: "iife", bundle: true, write: false,
  define: { __FIELD_GEOMETRY__: JSON.stringify(geometry) },
}).outputFiles[0].text;
const photo = { src, title: "Coast", filename: "coast.jpg", width: 400, height: 600 };
const trail = { stops: [{ id: station.id, localTitle: "新站名 <i>", title: "Ham Tin Wan" }] };

function page(path = "/field-notes?stop=2") {
  const { window } = new JSDOM(`
    <meta id="entry-settings" data-entry-read="high" content="/settings">
    <meta id="entry-catalog" data-entry-read="auto" content="/catalog">
    <section id="route-entry"><h1>Field notes</h1><div class="entry-chart"></div></section>`,
  { url: "https://gallery.test" + path, runScripts: "outside-only" });
  const root = window.document.querySelector("section");
  const images = [];
  const settings = Promise.withResolvers();
  const catalog = Promise.withResolvers();
  window.fetch = async url => ({
    ok: true, json: async () => ({ result: await (url.endsWith("/settings") ? settings : catalog).promise }),
  });
  window.Image = function () {
    const image = window.document.createElement("img");
    images.push(image);
    return image;
  };
  window.eval(readFileSync("src/entryReads.js", "utf8"));
  window.eval(script);
  return { root, window, images, settings, catalog };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("the published chapter precedes the catalogue, only its matching preview can load", async () => {
  const { root, window, images, settings, catalog } = page();
  assert.equal(root.querySelector("svg"), null);
  assert.equal(window.__entryReads.size, 2);
  settings.resolve({ atlasSettings: { trail } });
  await settle();
  assert.equal(root.dataset.station, "ham-tin-wan");
  assert.equal(root.querySelectorAll("circle").length, 6);
  assert.match(root.textContent, /第 03 站.*7.71 km.*新站名 <i>/);
  assert.equal(root.querySelector("i"), null);
  assert.equal(images.length, 0);
  catalog.resolve({ photos: [photo] });
  await settle();
  assert.deepEqual(images.map(image => image.src), ["https://gallery.test/320.webp"]);
  images[0].onload();
  assert.equal(root.querySelector("img"), images[0]);
  window.close();
});

test("closed, unverified, regional, photo and unrelated links never flash a walk", async () => {
  for (const [path, atlasSettings] of [
    [undefined, { trail: null }], [undefined, null], [undefined, {}],
    ["/field-notes?area=saiKung", { trail }], ["/field-notes?photo=x", { trail }],
    ["/map/route?route=another", { trail }], ["/map?mode=photos&map-route=maclehose-section-2", { trail }],
  ]) {
    const ctx = page(path);
    ctx.catalog.resolve({ photos: [photo] });
    ctx.settings.resolve({ atlasSettings });
    await settle();
    assert.equal(ctx.root.querySelector("svg"), null);
    assert.equal(ctx.images.length, 0);
    ctx.window.close();
  }
});

test("both old bookmarks and map links select the right station without stale prints", async () => {
  for (const path of ["/map/route?route=maclehose-section-2&stop=ham-tin-wan",
    "/map?mode=routes&map-route=maclehose-section-2&map-stop=ham-tin-wan", "/field-notes?stop=2"]) {
    for (const changed of [true, false]) {
      const ctx = page(path);
      const stations = changed ? [{ id: station.id, photo: "a".repeat(40) }] : [];
      ctx.settings.resolve({ atlasSettings: { trail, stations } });
      ctx.catalog.resolve({ photos: changed ? [photo] : [] });
      await settle();
      assert.equal(ctx.root.dataset.station, station.id);
      assert.equal(ctx.images.length, 0);
      ctx.window.close();
    }
  }
});

test("public documents preserve the atlas overview and bypass Studio and drafts", () => {
  const { routes } = JSON.parse(readFileSync("vercel.json", "utf8"));
  const entries = routes.filter(route => route.dest?.endsWith("-entry.html"));
  function destination(path, query, iframe = false) {
    const match = entries.find(rule => new RegExp("^" + rule.src + "$").test(path) &&
      !rule.missing.some(condition => condition.type === "header" ? iframe : condition.key === query));
    if (match) return path.replace(new RegExp("^" + match.src + "$"), match.dest);
  }
  assert.equal(destination("/map"), "/atlas-entry.html");
  assert.equal(destination("/map", "mode"), "/map-entry.html");
  for (const page of ["field-notes", "yearbook", "light-clock", "exhibitions", "exhibition", "map/route"]) {
    const path = "/" + page;
    assert.equal(destination(path + "/"), (page === "map/route" ? "/field-notes" : path) + "-entry.html");
    for (const key of ["studio-preview", "page-content-preview", "page-draft", "preview", "feature-draft"]) {
      assert.equal(destination(path, key), undefined);
    }
    assert.equal(destination(path, undefined, true), undefined);
  }
});
