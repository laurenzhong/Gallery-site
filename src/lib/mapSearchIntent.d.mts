export type MapSearchIntent = {
  place: string;
  aliases: string[];
  keywords: string[];
  date: string;
  recent: boolean;
};
export type SearchTime = { assetId: string; capturedAt: string };
export type MapSearchShot = {
  index: number;
  clue: string;
  match: "likely" | "uncertain" | "unlikely";
  viewpoints: string[];
  keywords: string[];
};
export type SearchPhotoRef = { photoId: string; assetId: string };
export const searchPhotoLimit: number;
export function searchPhotos(values: unknown): SearchPhotoRef[] | null;
export function searchShots(values: unknown, count: number, intent: MapSearchIntent): MapSearchShot[] | null;
export const searchPrefix: string;
export const searchType: string;
export const searchExpiry: number;
export const searchLimit: number;
export const searchUUID: RegExp;
export function searchSlot(id: unknown): boolean;
export function searchText(value: unknown): string;
export function searchIntent(value: unknown, input: string): MapSearchIntent | null;
export function searchTimes(values: unknown): SearchTime[];
