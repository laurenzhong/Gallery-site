import type { Photo } from "../../data/photos";
import type { AtlasSettings } from "../../lib/atlasSettings.ts";
import { fieldArea, photoKey, type FieldArea } from "./fieldLinks.ts";

export { fieldArea, fieldAreas, fieldHref, photoKey, type FieldArea } from "./fieldLinks.ts";

// Old publications can lack a date in the image release. Use the archive's
// camera time for ordering and display, never its place to position a photo.
declare const __ATLAS_FALLBACK_DATES__: Readonly<Record<string, string | undefined>>;

export { illustrations } from "../../lib/atlasSettings.ts";

// Both editors can reference the same image. Always resolve hashes against
// the current public catalogue, keeping the story cover first.
export function stationPhotos(station: AtlasSettings["stations"][number], byKey: Map<string, Photo>) {
  const keys = new Set([station.photo, ...station.extraPhotos ?? []]);
  return Array.from(keys).flatMap(key => key ? byKey.get(key) ?? [] : []);
}

export function captureTime(photo: Photo) {
  const key = photoKey(photo);
  const stored = typeof __ARCHIVE_CAPTURE_DATES__ === "undefined" ? undefined : __ARCHIVE_CAPTURE_DATES__[key];
  return stored || photo.capturedAt ||
    (typeof __ATLAS_FALLBACK_DATES__ !== "undefined" && __ATLAS_FALLBACK_DATES__[key]) || "";
}

// The filmstrip and reader must agree on both the count and the sequence,
// including photos published under more than one record in the archive.
export function areaPhotos(photos: Photo[], area: FieldArea) {
  const byKey = new Map<string, Photo>();
  for (const photo of photos) {
    if (fieldArea(photo) === area) byKey.set(photoKey(photo), photo);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const left = captureTime(a), right = captureTime(b);
    if (!left || !right) return Number(!!right) - Number(!!left);
    return left.localeCompare(right);
  });
}
