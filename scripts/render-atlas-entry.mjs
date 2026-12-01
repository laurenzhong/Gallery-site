import { readFile, writeFile } from "node:fs/promises";
import { atlasDocumentMarkup, atlasPinPreloads, mapQueryUrl, photographyHeader } from "../dist-ssr/archive.mjs";
import { atlasCoverLinks } from "./atlas-cover-links.mjs";

const file = "dist/atlas-entry.html";
const shell = await readFile(file, "utf8");
const chart = shell.match(/<link id="atlas-geography-preload"[^>]+href="([^"]+)"/)?.[1];
const root = '<div data-atlas-entry id="root"></div>';
if (!chart || !shell.includes(root)) throw new Error("Atlas entry is missing its chart or root");

const markup = atlasDocumentMarkup(chart);
let pinLinks = "";
if (mapQueryUrl) {
  let documents;
  try {
    const response = await fetch(mapQueryUrl, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw Error("HTTP " + response.status);
    documents = (await response.json()).result;
  } catch (error) {
    console.warn("Map cover preloads skipped:", String(error));
  }
  if (documents) pinLinks = await atlasCoverLinks(atlasPinPreloads(documents));
}
await writeFile(file, shell.replace("</head>", () => pinLinks + "</head>").replace(root, () => '<div data-atlas-entry id="root">' + markup + "</div>"));

const homeFile = "dist-ssr/photography.html";
const homeShell = await readFile(homeFile, "utf8");
const emptyRoot = '<div id="root"></div>';
if (!homeShell.includes(emptyRoot)) throw new Error("Photography entry is missing its root");
await writeFile(homeFile, homeShell.replace(emptyRoot, () =>
  '<div id="root">' + photographyHeader + '<!--photography-cover--></div>'));
