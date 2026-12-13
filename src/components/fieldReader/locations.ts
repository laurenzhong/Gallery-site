import type { Photo } from "../../data/photos";
import { fieldArea, photoKey, type FieldArea } from "./fieldLinks.ts";
import catalog from "../explore/frames.json" with { type: "json" };

export { fieldArea, fieldAreas, fieldHref, photoKey, type FieldArea } from "./fieldLinks.ts";

// Old publications can lack a date in the image release. Use the archive's
// camera time for ordering and display, never its place to position a photo.
let captureTimes: Map<string, string> | undefined;

export { illustrations } from "../../lib/atlasSettings.ts";

export function captureTime(photo: Photo) {
  const key = photoKey(photo);
  const stored = typeof __ARCHIVE_CAPTURE_DATES__ === "undefined" ? undefined : __ARCHIVE_CAPTURE_DATES__[key];
  const published = stored || photo.capturedAt;
  if (published) return published;
  captureTimes ??= new Map(catalog.map(frame => [frame.hash, frame.at]));
  return captureTimes.get(key) || "";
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
