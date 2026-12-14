import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

export const giftDirectory = resolve("dist-ssr/photo-gifts");

export function giftsEnabled(env) {
  return env.PHOTO_GIFT_ENABLED === "1" && (env.VERCEL_ENV === undefined || env.VERCEL_ENV === "production");
}

export function artworkKey(photo) {
  return createHash("sha256").update(photo.id + photo.url).digest("hex");
}

// The current build's manifest is the allowlist, even if a prior local build
// left output behind. Always intersect it with the current published catalog.
async function manifest(env, directory) {
  if (!giftsEnabled(env)) return {};
  try {
    return JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")) || {};
  } catch {
    return {};
  }
}

async function artworkPaths(photo, entries, directory) {
  const key = artworkKey(photo);
  const pair = entries[key];
  if (!Array.isArray(pair) || pair.length !== 2 ||
      !(pair[0] >= 4 && pair[0] <= 2_000_000 && pair[1] >= 4 && pair[1] <= 180_000)) return null;
  const paths = [join(directory, key + ".jpg"), join(directory, key + ".preview.jpg")];
  try {
    const stats = await Promise.all(paths.map(path => stat(path)));
    return stats.every((file, i) => file.isFile() && file.size === pair[i]) ? paths : null;
  } catch {
    return null;
  }
}

export async function preparedPhotos(catalog, { env = process.env, directory = giftDirectory } = {}) {
  if (!catalog?.length) return [];
  const entries = await manifest(env, directory);
  const paths = await Promise.all(catalog.map(photo => artworkPaths(photo, entries, directory)));
  return catalog.filter((_, index) => paths[index]);
}

export async function readArtwork(photo, { env = process.env, directory = giftDirectory } = {}) {
  if (!photo) return null;
  const paths = await artworkPaths(photo, await manifest(env, directory), directory);
  if (!paths) return null;
  try {
    const [attachment, preview] = await Promise.all(paths.map(path => readFile(path)));
    return { attachment, preview };
  } catch {
    return null;
  }
}
