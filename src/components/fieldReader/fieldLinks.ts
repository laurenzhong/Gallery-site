import type { Photo } from "../../data/photos.ts";

export const fieldAreas = {
  maclehose: "麦理浩径第二段",
  saiKung: "香港 · 西贡",
  kowloon: "香港 · 九龙",
  shenzhen: "深圳",
  hangzhou: "杭州",
  shitan: "温岭 · 石塘",
  east: "浙东海岸",
  ridge: "浙东山地",
} as const;

export type FieldArea = keyof typeof fieldAreas;

export function photoKey(photo: Photo) {
  return photo.hash || photo.src.match(/\/([a-f0-9]{40})-\d+x\d+\./)?.[1] || photo.id;
}

// The collections cover specific parts of the archive. Never infer a location
// from a route illustration or an older snapshot of a photo's EXIF.
export function fieldArea(photo: Photo): FieldArea | undefined {
  const { latitude: lat, longitude: lng, coordinateVisibility } = photo;
  if (coordinateVisibility !== undefined && coordinateVisibility !== "exact") return;
  if (typeof lat !== "number" || typeof lng !== "number") return;
  if (lat >= 30 && lat <= 30.5 && lng >= 119.8 && lng <= 120.5) return "hangzhou";
  if (lat >= 28.8 && lat <= 29.4 && lng >= 120.4 && lng <= 121.4) return "ridge";
  if (lat >= 28 && lat < 28.8 && lng >= 121 && lng <= 122) {
    return lng > 121.55 && lat < 28.3 ? "shitan" : "east";
  }
  if (lat >= 22.45 && lat <= 22.8 && lng >= 113.7 && lng <= 114.6) return "shenzhen";
  if (lat >= 22.25 && lat < 22.45 && lng >= 114.1 && lng <= 114.5) {
    return lng > 114.3 ? "saiKung" : "kowloon";
  }
}

export function fieldHref(photo: Photo) {
  return fieldArea(photo) ? `/field-notes?photo=${encodeURIComponent(photoKey(photo))}` : undefined;
}
