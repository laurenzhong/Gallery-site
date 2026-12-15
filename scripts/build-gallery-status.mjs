import { readFile, writeFile } from "node:fs/promises";
import { galleryImageReleaseFile } from "../src/lib/galleryImagePaths.ts";
import archive from "../src/data/yearArchive.json" with { type: "json" };
import frames from "../src/components/explore/frames.json" with { type: "json" };
import { mapCaptureIndex } from "./map-capture-index.mjs";

const release = JSON.parse(await readFile(galleryImageReleaseFile, "utf8"));
// Only the photo function needs the index. Keep it outside the public dist tree.
const dates = mapCaptureIndex(archive, frames, release?.archiveCaptureDates);
await writeFile("dist-ssr/photo-capture-dates.json", JSON.stringify(dates));

// The public report carries aggregate counts only.
const sitemap = await readFile("dist/sitemap.xml", "utf8");
const report = {
  builtAt: new Date().toISOString(),
  production: process.env.VERCEL_ENV === "production",
  images: Object.keys(release?.files || {}).length,
  stories: (sitemap.match(/<loc>[^<]*\/stories\//g) ?? []).length,
  pages: (sitemap.match(/<loc>/g) ?? []).length,
};
await writeFile("dist/gallery-release.json", JSON.stringify(report));
