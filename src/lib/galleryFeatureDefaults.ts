import snapshot from "../data/yearArchive.json" with { type: "json" };
import frameMetadata from "../components/explore/frames.json" with { type: "json" };
import { normalizeCaptureTime } from "./captureTime.ts";
import { galleryDefaults } from "./galleryFeatures.ts";
import type { GalleryFeatureKey } from "./galleryFeatureQuery.ts";

export type FeaturePhoto = { hash: string; id: string };
export type FeatureDate = { hash?: string; capturedAt?: string; liveDate?: string };
export const visiblePhoto = "isHidden != true && category->isVisible != false && defined(image.asset->url)";
export const featureDateFields = `"hash": image.asset->sha1hash, "capturedAt": image.asset->metadata.exif.DateTimeOriginal,
  defined(liveVideo.asset) => {"liveDate": date}`;

// Keep the picker and validation aligned with the archive. A photo's editable
// publication date may be unrelated to the camera timestamp.
const dates = new Map(frameMetadata.map(frame => [frame.hash, frame.at]));
for (const frame of snapshot) if (frame.capturedAt) dates.set(frame.hash, frame.capturedAt);

export function featureCaptureDate(photo: FeatureDate) {
  return (photo.hash && dates.get(photo.hash)) || normalizeCaptureTime(photo.capturedAt) || photo.liveDate;
}

export function hasClockTime(at?: string) {
  return !!at?.slice(11, 19) && at.slice(11, 19) !== "00:00:00";
}

export function yearbookMonthFilter(month: string) {
  const monthHashes = [...dates].filter(([, at]) => at?.startsWith(month)).map(([hash]) => hash);
  return {
    filter: `(image.asset->sha1hash in $monthHashes ||
      string::startsWith(image.asset->metadata.exif.DateTimeOriginal, $month) ||
      string::startsWith(image.asset->metadata.exif.DateTimeOriginal, $exifMonth) ||
      (defined(liveVideo.asset) && string::startsWith(date, $month)))`,
    params: { monthHashes, month, exifMonth: month.replace("-", ":") },
  };
}

// Studio only. Resolve the original curations against the same published
// catalogue as the website. Initial values never create or mutate documents.
export function initialGalleryFeature(key: GalleryFeatureKey, photos: FeaturePhoto[] = snapshot) {
  function reference(hash: string) {
    const match = photos.find(photo => photo.hash?.startsWith(hash));
    return match && { _type: "reference", _ref: match.id };
  }
  const cover = (url: string) => reference(url.split("/").pop()!.split("-")[0]);
  const references = (hashes: string[]) => hashes.flatMap(hash => {
    const ref = reference(hash);
    return ref ? [{ ...ref, _key: hash }] : [];
  });
  if (key === "atlasSettings") {
    const { title, photosLabel, routesLabel, intro, showStats, showTrailCard, trailTitle, trailIntro, areas, stations } = galleryDefaults.atlasSettings;
    return {
      title, photosLabel, routesLabel, intro, showStats, showTrailCard, trailTitle, trailIntro,
      areas: areas.map(area => ({ ...area, _key: area.id, _type: "atlasArea" })),
      stations: stations.map(({ id, photo, note }) => ({
        _type: "atlasStation", _key: id, id, note, ...(photo && { photo: reference(photo) }),
      })),
    };
  }
  if (key === "exhibitionProgram") {
    const program = galleryDefaults.exhibitionProgram;
    return {
      ...program,
      editions: program.editions.map(edition => ({
        ...edition, _type: "exhibitionEdition", _key: edition.id, isHidden: false,
        cover: cover(edition.cover),
        chapters: edition.chapters.map((chapter, index) => ({
          _type: "exhibitionChapter", _key: edition.id + "-" + index,
          title: chapter.title, frames: references(chapter.frames),
        })),
      })),
    };
  }
  if (key === "lightClockSettings") {
    const clock = galleryDefaults.lightClockSettings;
    return { ...clock, cover: cover(clock.cover), opening: reference(clock.opening!), reel: references(clock.reel) };
  }
  if (key === "yearbookSettings") return { ...galleryDefaults.yearbookSettings, months: [] };
  return { ...galleryDefaults.archiveSettings };
}
