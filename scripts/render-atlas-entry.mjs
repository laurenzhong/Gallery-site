import { readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as renderer from "../dist-ssr/archive.mjs";
import { atlasOverview } from "./atlas-cover-links.mjs";
import { prepareAtlasShell } from "./atlas-inline-styles.mjs";
import { renderPhotographyEntry } from "./render-photography-entry.mjs";

const file = "dist/atlas-entry.html";
const { html: shell, chart } = prepareAtlasShell(await readFile(file, "utf8"),
  href => readFileSync("dist" + href, "utf8"), renderer.routeHead("atlas"));
const root = '<div data-atlas-entry id="root"></div>';
if (!shell.includes(root)) throw new Error("Atlas entry is missing its root");

let overview;
if (renderer.mapQueryUrl) {
  let documents;
  try {
    const response = await fetch(renderer.mapQueryUrl, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error("HTTP " + response.status);
    documents = (await response.json()).result;
  } catch (error) {
    console.warn("Map cover preloads skipped:", String(error));
  }
  if (documents) overview = await atlasOverview(renderer.atlasPinPreloads(documents));
}
const markup = renderer.atlasDocumentMarkup(chart, overview);
await writeFile(file, shell.replace("</head>", () => (overview?.links ?? "") + "</head>")
  .replace(root, () => '<div data-atlas-entry id="root">' + markup + "</div>"));

const homeFile = "dist-ssr/photography.html";
const homeShell = await readFile(homeFile, "utf8");
const emptyRoot = '<div id="root"></div>';
if (!homeShell.includes(emptyRoot)) throw new Error("Photography entry is missing its root");
const photographyShell = homeShell.replace(emptyRoot, () =>
  '<div id="root">' + renderer.photographyHeader + '<!--photography-cover--></div>');
await writeFile(homeFile, photographyShell);
const config = await readFile("dist/photography-entry.json", "utf8").then(JSON.parse).catch(error => {
  if (error.code === "ENOENT") return;
  throw error;
});

async function readPublished(source, statement) {
  source.hostname = source.hostname.replace(".apicdn.sanity.io", ".api.sanity.io");
  source.searchParams.delete("query");
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(source, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: statement }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error("Published homepage query returned " + response.status);
      return (await response.json()).result;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

if (config) {
  const source = new URL(config.queryUrl);
  const entryQuery = source.searchParams.get("query");
  if (!entryQuery) throw new Error("Published homepage query is missing");
  const query = `{"entry": (${entryQuery}), "publication": ${config.homePublication ? `(${config.homePublication.query})` : "null"}}`;
  const [{ entry, publication }, photoScript] = await Promise.all([
    readPublished(source, query),
    readFile("dist-ssr/homepage-photos.js", "utf8"),
  ]);
  if (!entry || !Object.hasOwn(entry, "hero")) throw new Error("Published homepage entry is incomplete");
  let publicationPath;
  if (config.homePublication) {
    if (!Array.isArray(publication?.photos) || !Array.isArray(publication.publication?.pages)) {
      throw new Error("Published homepage catalogue is incomplete");
    }
    const json = JSON.stringify({ result: publication });
    const revision = createHash("sha256").update(json).digest("hex").slice(0, 12);
    publicationPath = `/assets/home-publication-${revision}.json`;
    await Promise.all([writeFile("dist" + publicationPath, json), writeFile("dist/home-publication.json", json)]);
  }
  const doc = renderPhotographyEntry(photographyShell, config, entry, renderer, photoScript, publicationPath, { deferApplication: true });
  await writeFile("dist/home-public.html", doc);
} else {
  await writeFile("dist/home-public.html", photographyShell);
}
