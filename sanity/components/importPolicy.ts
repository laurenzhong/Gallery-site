import { normalizeCaptureTime } from "../../src/lib/captureTime.ts";

export type MapVisibility = "private" | "approximate" | "exact";
export type ImportOptions = {
  isHidden: boolean;
  visibility: MapVisibility;
  aiEnabled: boolean;
  suggestLocations: boolean;
  aiLocation: "none" | "place" | "exact";
  audio: boolean;
};

export const defaults: ImportOptions = {
  isHidden: true, visibility: "private", aiEnabled: false, suggestLocations: false, aiLocation: "place", audio: false,
};

// A legacy or incomplete session must never silently opt in.
export function restoreOptions(saved?: Partial<ImportOptions>): ImportOptions {
  return {
    isHidden: saved?.isHidden !== false,
    visibility: saved?.visibility === "exact" || saved?.visibility === "approximate" ? saved.visibility : "private",
    aiEnabled: saved?.aiEnabled === true, audio: saved?.audio === true,
    suggestLocations: saved?.aiEnabled === true && saved.suggestLocations === true,
    aiLocation: saved?.aiLocation === "none" || saved?.aiLocation === "exact" ? saved.aiLocation : "place",
  };
}

export function needsLocationSuggestion(
  options: ImportOptions,
  item: { manualLocation?: string; exif: { location?: string; latitude?: number; longitude?: number } },
) {
  return options.aiEnabled && options.suggestLocations && !item.manualLocation?.trim() &&
    !item.exif.location && (item.exif.latitude == null || item.exif.longitude == null);
}

// Only claim second precision for a real camera timestamp, not a file's
// modification time or midnight synthesized from a date-only tag.
export function captureLocal(tags: Record<string, unknown>, date?: string) {
  const time = normalizeCaptureTime(tags.DateTimeOriginal) ?? normalizeCaptureTime(tags.CreateDate);
  return time && time.slice(0, 10) === date ? time : undefined;
}

export function importSettings(options: ImportOptions, importBatch: string, generateStory: boolean, prompt: string) {
  return {
    importBatch, isHidden: options.isHidden, aiEnabled: options.aiEnabled,
    aiLocation: options.aiLocation === "exact" && options.visibility !== "exact" ? "place" : options.aiLocation,
    ...(options.aiEnabled ? { aiClassification: {
      status: "queued", generateStory, ...(generateStory && { prompt: prompt.trim().slice(0, 1000) }),
    } } : {}),
  };
}

export function pendingImport<T extends { status: string; documentId?: string }>(item: T) {
  return !item.documentId && ["pending", "uploading", "error"].includes(item.status);
}

export function mapPreview(visibility: MapVisibility, latitude?: number, longitude?: number) {
  if (visibility === "private") return "不在地图显示";
  if (latitude == null || longitude == null) return "无坐标";
  const places = visibility === "exact" ? 5 : 2;
  return (places === 5 ? "精确位置" : "近似区域") + " · " + latitude.toFixed(places) + ", " + longitude.toFixed(places);
}
