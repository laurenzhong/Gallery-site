import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { build, transform } from "esbuild";
import { fieldGeometry, routeEntry } from "../dist-ssr/archive.mjs";

const shell = await readFile("dist-ssr/entry.html", "utf8");
const { shell: assets } = JSON.parse(await readFile("dist/.vite/route-preloads.json", "utf8"));
// Vite checks for a matching link before fetching dynamic dependencies.
// These styles are already in the shared document.
const markers = assets.filter(file => file.endsWith(".css"))
  .map(file => '<link disabled rel="stylesheet" crossorigin href="/' + file + '">').join("");
const root = '<div id="root"></div>';
if (!shell.includes(root) || shell.includes('rel="stylesheet"')) throw new Error("Invalid route entry template");

const { code: css } = await transform(await readFile("src/routeEntry.css", "utf8"), { loader: "css", minify: true });
const { outputFiles } = await build({
  entryPoints: ["src/fieldNoteEntry.ts"], format: "iife", target: "es2022", bundle: true,
  minify: true, write: false, define: { __FIELD_GEOMETRY__: JSON.stringify(fieldGeometry()) },
});
const script = "<script>" + outputFiles[0].text + "</script>";

for (const page of ["field-notes", "map", "yearbook", "light-clock", "exhibitions", "exhibition"]) {
  const { title, head, markup } = routeEntry(page);
  const html = shell.replace(/<title>[^<]*<\/title>/, () => "<title>" + title + " | Queenstown.top</title>")
    .replace(/(<meta name="viewport"[^>]*>)/, tag => tag + head)
    .replace("</head>", () => markers + "<style>" + css + "</style></head>")
    .replace(root, () => '<div id="root">' + markup + "</div>" + (page === "field-notes" || page === "map" ? script : ""));
  // Shared entry with inline styles is ~24 KB. Allow up to 10 KB extra for
  // navigation, read hints, and the field reader's single-station preview.
  const size = gzipSync(html).length;
  if (size > 34000 || !html.includes('id="site-document-menu"')) throw new Error(page + " entry failed (" + size + " bytes)");
  console.log(page + " document: " + size + " bytes gzip");
  await writeFile("dist/" + page + "-entry.html", html);
}
