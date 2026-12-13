import { galleryDefaults } from "./galleryFeatures.ts";

// Resolve only the fields the public readers consume. A stale reference must
// never restore a hidden photograph through the built-in archive snapshot.
const visible = '_type == "photo" && isHidden != true && category->isVisible != false && defined(image.asset->url)';
const hash = '->{"key": select(' + visible + ' => image.asset->sha1hash)}.key';
const image = '->{"src": select(' + visible + ' => image.asset->url)}.src';

const projections = {
  exhibitionProgram: `{ title, showOnHome, "editions": editions[isHidden != true]{
    id, title, name, introduction, caption, sound, "cover": cover${image},
    chapters[]{title, "frames": frames[]${hash}}
  }}`,
  atlasSettings: `{title, photosLabel, routesLabel, intro, showStats, showTrailCard, trailTitle, trailIntro,
    "trailCover": trailCover${hash}, areas[]{id, label}, stations[]{id, note, "photo": photo${hash}}}`,
  archiveSettings: "{yearbookLabel, timelineLabel, colourLabel, sheetLabel, density, palette}",
  yearbookSettings: `{title, bookTitle, defaultYear, showPlaces, showPalette,
    months[]{month, "main": main${hash}, "other": other${hash}}}`,
  lightClockSettings: `{title, name, caption, "cover": cover${image}, "opening": opening${hash},
    "reel": reel[]${hash}, showSolar, showNear}`,
};

export type GalleryFeatureKey = keyof typeof projections;
export const galleryFeatureKeys = Object.keys(projections) as GalleryFeatureKey[];

export function galleryFeatureQuery(keys: GalleryFeatureKey[] = galleryFeatureKeys) {
  const fields = keys.map(key => {
    const document = `*[_id == "${key}" && _type == "${key}"][0]${projections[key]}`;
    if (key === "atlasSettings") {
      // Only the six story anchors are chapters. Manual attachments are not
      // displayed when the route is configured to select photos by GPS.
      const stationIds = galleryDefaults.atlasSettings.stations.map(station => station.id);
      return `"atlasSettings": {...coalesce(${document}, {}), "trail": *[
        _type == "mapRoute" && sourceRouteId == "maclehose-section-2" && isVisible != false
      ][0]{ "stops": stops[_key in ${JSON.stringify(stationIds)}]{
        "id": _key, title, localTitle, time, note,
        "extraPhotos": select(^.photoSelection != "gps" => photos[]${hash})
      } }}`;
    }
    return `"${key}": ${document}`;
  });
  // The built-in programme also follows photo and category visibility before
  // the first singleton is published. Never send private location metadata.
  const covers = [
    ...(keys.includes("exhibitionProgram") ? galleryDefaults.exhibitionProgram.editions.map(show => show.cover) : []),
    ...(keys.includes("lightClockSettings") ? [galleryDefaults.lightClockSettings.cover] : []),
  ];
  if (covers.length) {
    const hashes = covers.map(url => url.split("/").pop()!.split("-")[0]);
    fields.push(`"availableCovers": *[${visible} && image.asset->sha1hash in ${JSON.stringify(hashes)}].image.asset->sha1hash`);
  }
  return "{" + fields.join(",").replace(/\s+/g, " ") + "}";
}

export const featureDraftParam = "feature-draft";
export const featureDraftNavigate = "gallery-feature:navigate";
export const featureDraftReady = "gallery-feature:ready";
export const featureDraftContent = "gallery-feature:content";
