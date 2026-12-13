import { atlasDefaults, type AtlasSettings } from "./atlasSettings.ts";
import { defaultReel, exhibitions, type ExhibitionEdition } from "../data/exhibitions.ts";
import { galleryAssetBase } from "./imageUrl.ts";
import type { GalleryFeatureKey } from "./galleryFeatureQuery.ts";

export type ExhibitionProgram = { title: string; showOnHome: boolean; editions: ExhibitionEdition[] };
export type YearbookSettings = {
  title: string; bookTitle: string; defaultYear?: number; showPlaces: boolean; showPalette: boolean;
  months: { month: string; main: string; other?: string }[];
};
export type ArchiveSettings = {
  yearbookLabel: string; timelineLabel: string; colourLabel: string; sheetLabel: string;
  density: number; palette?: string[];
};
export type LightClockSettings = {
  title: string; name: string; caption: string; cover: string; opening?: string;
  reel: string[]; showSolar: boolean; showNear: boolean;
};
export type GalleryFeatures = {
  atlasSettings: AtlasSettings;
  exhibitionProgram: ExhibitionProgram;
  archiveSettings: ArchiveSettings;
  yearbookSettings: YearbookSettings;
  lightClockSettings: LightClockSettings;
};
export type GalleryFeatureDocuments = Partial<Record<GalleryFeatureKey, Record<string, unknown> | null>> & { availableCovers?: string[] };

export const galleryDefaults: GalleryFeatures = {
  atlasSettings: atlasDefaults,
  exhibitionProgram: { title: "Exhibitions", showOnHome: true, editions: exhibitions },
  archiveSettings: {
    yearbookLabel: "Yearbook", timelineLabel: "Timeline", colourLabel: "Colour", sheetLabel: "Contact sheet", density: 3,
  },
  yearbookSettings: { title: "Yearbook", bookTitle: "年度摄影书", showPlaces: true, showPalette: true, months: [] },
  lightClockSettings: {
    title: "Light Clock", name: "光影时钟", caption: "一分钟，从晨曦到入夜。",
    cover: galleryAssetBase + "5b62d1480b3154d0f9a14120733c84c106a2faea-5970x3980.jpg",
    opening: "5b62d1480b3154d0f9a14120733c84c106a2faea",
    reel: defaultReel, showSolar: true, showNear: true,
  },
};

type Fields = Record<string, unknown>;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const objects = (value: unknown) => list(value).filter((item): item is Fields => !!item && typeof item === "object");
const text = (value: unknown, fallback = "") => typeof value === "string" && value.trim() || fallback;
const photoHash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? value : undefined;
const hashes = (value: unknown) => [...new Set(list(value).flatMap(item => photoHash(item) ?? []))];
const coverUrl = (value: unknown) => typeof value === "string" &&
  /^https:\/\/cdn\.sanity\.io\/images\/[a-z0-9]+\/[\w-]+\/[a-f0-9]{40}-\d+x\d+\.[a-z0-9]+$/.test(value) ? value : "";
const integer = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

function programSettings(doc: Fields): ExhibitionProgram {
  const ids = new Set<string>();
  const editions: ExhibitionEdition[] = [];
  for (const row of objects(doc.editions)) {
    const id = text(row.id), cover = coverUrl(row.cover), title = text(row.title), name = text(row.name);
    if (row.isHidden === true || !cover || !title || !name || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || ids.has(id)) continue;
    const used = new Set<string>();
    const chapters = objects(row.chapters).flatMap(chapter => {
      const heading = text(chapter.title);
      if (!heading) return [];
      const frames = hashes(chapter.frames).filter(hash => !used.has(hash));
      for (const hash of frames) used.add(hash);
      return frames.length ? [{ title: heading, frames }] : [];
    });
    if (!chapters.length) continue;
    ids.add(id);
    editions.push({
      id, title, name, cover, introduction: text(row.introduction), caption: text(row.caption),
      sound: row.sound === "wind" ? "wind" : "surf", chapters,
    });
  }
  // A published empty selection is deliberate. Never resurrect an unpublished show.
  return { title: text(doc.title, galleryDefaults.exhibitionProgram.title), showOnHome: doc.showOnHome !== false, editions };
}

function archiveSettings(doc: Fields): ArchiveSettings {
  const defaults = galleryDefaults.archiveSettings;
  const palette = [...new Set(list(doc.palette).map(item => text(item).toLowerCase()).filter(c => /^#[a-f0-9]{6}$/.test(c)))];
  return {
    yearbookLabel: text(doc.yearbookLabel, defaults.yearbookLabel),
    timelineLabel: text(doc.timelineLabel, defaults.timelineLabel),
    colourLabel: text(doc.colourLabel, defaults.colourLabel),
    sheetLabel: text(doc.sheetLabel, defaults.sheetLabel),
    density: integer(doc.density, 1, 5) ?? defaults.density,
    palette: palette.length >= 2 && palette.length <= 12 ? palette : undefined,
  };
}

function atlasSettings(doc: Fields): AtlasSettings {
  const defaults = atlasDefaults;
  const areas: AtlasSettings["areas"] = [];
  // Labels and order are editorial. The region IDs and coordinate rules are stable.
  const remaining = new Set(defaults.areas);
  for (const area of objects(doc.areas)) {
    const known = defaults.areas.find(row => row.id === area.id);
    if (known && remaining.delete(known)) areas.push({ ...known, label: text(area.label, known.label) });
  }
  const stops = objects((doc.trail as Fields | undefined)?.stops);
  const entries = objects(doc.stations);
  return {
    title: text(doc.title, defaults.title), photosLabel: text(doc.photosLabel, defaults.photosLabel),
    routesLabel: text(doc.routesLabel, defaults.routesLabel), intro: text(doc.intro, defaults.intro),
    showStats: doc.showStats !== false, showTrailCard: doc.showTrailCard !== false,
    trailTitle: text(doc.trailTitle, defaults.trailTitle), trailIntro: text(doc.trailIntro, defaults.trailIntro),
    trailCover: photoHash(doc.trailCover), trailAvailable: doc.trail !== null,
    areas: [...areas, ...remaining],
    stations: defaults.stations.map(station => {
      const item = entries.find(row => row.id === station.id);
      const stop = stops.find(row => row.id === station.id);
      return {
        id: station.id, title: text(stop?.title, station.title), localTitle: text(stop?.localTitle, station.localTitle),
        note: text(item?.note, station.note), photo: item ? photoHash(item.photo) : station.photo,
        ...(stop && {
          time: text(stop.time) || undefined, routeNote: text(stop.note) || undefined,
          extraPhotos: hashes(stop.extraPhotos),
        }),
      };
    }),
  };
}

function yearbookSettings(doc: Fields): YearbookSettings {
  const defaults = galleryDefaults.yearbookSettings;
  const months = objects(doc.months).flatMap(row => {
    const month = text(row.month), main = photoHash(row.main), other = photoHash(row.other);
    return main && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? [{ month, main, other: main !== other ? other : undefined }] : [];
  });
  return {
    title: text(doc.title, defaults.title), bookTitle: text(doc.bookTitle, defaults.bookTitle),
    showPlaces: doc.showPlaces !== false, showPalette: doc.showPalette !== false,
    defaultYear: integer(doc.defaultYear, 1000, 9999), months,
  };
}

function clockSettings(doc: Fields): LightClockSettings {
  const defaults = galleryDefaults.lightClockSettings;
  return {
    title: text(doc.title, defaults.title), name: text(doc.name, defaults.name), caption: text(doc.caption, defaults.caption),
    cover: coverUrl(doc.cover), opening: photoHash(doc.opening), reel: hashes(doc.reel),
    showSolar: doc.showSolar !== false, showNear: doc.showNear !== false,
  };
}

// Missing keys belong to other routes. A null document means this singleton
// has never been published or has been explicitly removed.
export function resolveGalleryFeatures(documents: GalleryFeatureDocuments, base = galleryDefaults): GalleryFeatures {
  const result = { ...base };
  const { exhibitionProgram, yearbookSettings: book, archiveSettings: archive, lightClockSettings: clock } = documents;
  if (documents.atlasSettings !== undefined) result.atlasSettings = documents.atlasSettings ? atlasSettings(documents.atlasSettings) : galleryDefaults.atlasSettings;
  if (exhibitionProgram !== undefined) result.exhibitionProgram = exhibitionProgram ? programSettings(exhibitionProgram) : galleryDefaults.exhibitionProgram;
  if (archive !== undefined) result.archiveSettings = archive ? archiveSettings(archive) : galleryDefaults.archiveSettings;
  if (book !== undefined) result.yearbookSettings = book ? yearbookSettings(book) : galleryDefaults.yearbookSettings;
  if (clock !== undefined) result.lightClockSettings = clock ? clockSettings(clock) : galleryDefaults.lightClockSettings;
  if (Array.isArray(documents.availableCovers)) {
    const visible = (url: string) => documents.availableCovers!.includes(url.split("/").pop()!.split("-")[0]);
    if (exhibitionProgram === null) {
      const editions = result.exhibitionProgram.editions.filter(show => visible(show.cover));
      result.exhibitionProgram = { ...result.exhibitionProgram, editions };
    }
    if (clock === null && !visible(result.lightClockSettings.cover)) {
      result.lightClockSettings = { ...result.lightClockSettings, cover: "" };
    }
  }
  return result;
}
