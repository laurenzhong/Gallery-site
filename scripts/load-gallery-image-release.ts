import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { galleryImageReleaseFile } from "../src/lib/galleryImagePaths.ts";
import { downloadGalleryImageRelease, parseGalleryImageRelease } from "./gallery-image-release.ts";

// Vercel can restore this directory from deployments that encoded images.
// Discard it in the hosted build so it cannot be uploaded back into the cache.
if (process.env.VERCEL === "1" && process.env.VERCEL_DEPLOYMENT_ID && process.platform === "linux") {
  const legacyCache = "node_modules/.cache/gallery";
  if (existsSync(legacyCache)) {
    await rm(legacyCache, { recursive: true, force: true });
    console.log("Removed the legacy gallery image encoding cache from the Vercel build");
  }
}

const selected = process.env.GALLERY_IMAGE_RELEASE;
const localFile = process.env.GALLERY_IMAGE_MANIFEST_FILE;
let release;
if (localFile) {
  release = parseGalleryImageRelease(await readFile(localFile, "utf8"));
} else if (selected) {
  release = await downloadGalleryImageRelease(selected);
}

await mkdir(dirname(galleryImageReleaseFile), { recursive: true });
await writeFile(galleryImageReleaseFile, JSON.stringify(release ?? null));
console.log(release ? `Loaded gallery image metadata for ${Object.keys(release.files).length} images` :
  "No gallery image release selected; using Sanity image delivery");
