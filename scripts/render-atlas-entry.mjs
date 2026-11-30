import { readFile, writeFile } from "node:fs/promises";
import { atlasDocumentMarkup } from "../dist-ssr/archive.mjs";

const file = "dist/atlas-entry.html";
const shell = await readFile(file, "utf8");
const chart = shell.match(/<link id="atlas-geography-preload"[^>]+href="([^"]+)"/)?.[1];
const root = '<div data-atlas-entry id="root"></div>';
if (!chart || !shell.includes(root)) throw new Error("Atlas entry is missing its chart or root");

const markup = atlasDocumentMarkup(chart);
await writeFile(file, shell.replace(root, () => '<div data-atlas-entry id="root">' + markup + "</div>"));
