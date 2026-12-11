import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { galleryImageBase, galleryImageReleaseFile } from "../src/lib/galleryImagePaths.ts";
import { parseGalleryImageRelease, releaseHash } from "./gallery-image-release.ts";

// Vercel can restore this directory from deployments that encoded images.
// Discard it in the hosted build so it cannot be uploaded back into the cache.
if (process.env.VERCEL === "1" && process.env.VERCEL_DEPLOYMENT_ID && process.platform === "linux") {
  const legacyCache = "node_modules/.cache/gallery";
  if (existsSync(legacyCache)) {
    await rm(legacyCache, { recursive: true, force: true });
    console.log("Removed the legacy gallery image encoding cache from the Vercel build");
  }
}

async function download(path: string) {
  const response = await fetch(galleryImageBase + path, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Gallery image release ${path} returned HTTP ${response.status}`);
  return response.text();
}

const selected = process.env.GALLERY_IMAGE_RELEASE;
const localFile = process.env.GALLERY_IMAGE_MANIFEST_FILE;
let text: string | undefined;
if (localFile) {
  text = await readFile(localFile, "utf8");
} else if (selected) {
  const nonce = `?build=${encodeURIComponent(process.env.VERCEL_DEPLOYMENT_ID ?? String(Date.now()))}`;
  const id = selected === "latest" ? JSON.parse(await download("current.json" + nonce)).release : selected;
  if (typeof id !== "string" || !releaseHash.test(id)) throw new Error("Invalid gallery image release ID");
  text = await download(`releases/${id}.json`);
  if (createHash("sha256").update(text).digest("hex") !== id) throw new Error("Gallery image release checksum mismatch");
}

await mkdir(dirname(galleryImageReleaseFile), { recursive: true });
const release = text === undefined ? null : parseGalleryImageRelease(text);
await writeFile(galleryImageReleaseFile, JSON.stringify(release));
console.log(release ? `Loaded gallery image metadata for ${Object.keys(release.files).length} images` :
  "No gallery image release selected; using Sanity image delivery");
