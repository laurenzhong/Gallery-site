import { readFile, writeFile } from "node:fs/promises";
import { galleryImageReleaseFile } from "../src/lib/galleryImagePaths.ts";

// Ship only aggregate counts. The presence of the file on the destination
// means the finished build was actually served, unlike a deploy hook response.
const release = JSON.parse(await readFile(galleryImageReleaseFile, "utf8"));
const sitemap = await readFile("dist/sitemap.xml", "utf8");
const report = {
  builtAt: new Date().toISOString(),
  production: process.env.VERCEL_ENV === "production",
  images: Object.keys(release?.files || {}).length,
  stories: (sitemap.match(/<loc>[^<]*\/stories\//g) ?? []).length,
  pages: (sitemap.match(/<loc>/g) ?? []).length,
};
await writeFile("dist/gallery-release.json", JSON.stringify(report));
