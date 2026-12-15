export type MapSearchIntent = {
  place: string;
  aliases: string[];
  keywords: string[];
  date: string;
  recent: boolean;
};
export type SearchTime = { assetId: string; capturedAt: string };
export const searchPrefix: string;
export const searchType: string;
export const searchExpiry: number;
export const searchLimit: number;
export const searchUUID: RegExp;
export function searchSlot(id: unknown): boolean;
export function searchText(value: unknown): string;
export function searchIntent(value: unknown, input: string): MapSearchIntent | null;
export function searchTimes(values: unknown): SearchTime[];
