import { copyFile, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

// Render the About page into the built shell so the first response has content
// even before the client bundle runs. Falls back to the app shell when the CMS
// read fails so a build never blocks on it.
try {
  const [shell, renderer] = await Promise.all([
    readFile("dist-ssr/entry.html", "utf8"),
    import(pathToFileURL("dist-ssr/archive.mjs").href),
  ]);
  let settings = null;
  if (renderer.aboutQueryUrl) {
    const response = await fetch(renderer.aboutQueryUrl, { signal: AbortSignal.timeout(8000) });
    if (response.ok) settings = (await response.json()).result?.siteSettings ?? null;
  }
  const { markup, title, description } = renderer.aboutDocument(settings);
  const html = shell
    .replace('<div id="root"></div>', '<div id="root">' + markup + "</div>")
    .replace(/<title>[^<]*<\/title>/, "<title>" + escapeHtml(title) + "</title>")
    .replace(/(<meta name="description" content=")[^"]*(")/, "$1" + escapeHtml(description) + "$2");
  await writeFile("dist/about.html", html);
  console.log("Generated about.html with server-rendered content");
} catch (error) {
  console.warn("Falling back to the app shell for /about:", error?.message ?? error);
  await copyFile("dist/index.html", "dist/about.html");
}
