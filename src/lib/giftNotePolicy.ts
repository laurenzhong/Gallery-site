import { visiblePhoto } from "./featurePhotoFilter.ts";
import { giftCriteria } from "./giftNoteSource.mjs";
export { giftNoteSourceQuery } from "./giftNoteSource.mjs";

export const giftPhotoFilter = `${visiblePhoto} && ${giftCriteria}`;

// Clearing a note intentionally is possible by disabling auto-generation.
// Hand edits always win, including edits made while a request was in flight.
export type GiftNoteItem = {
  photo?: { _ref?: string }; noteAuto?: boolean; note?: string; noteGenerated?: string; notePhotoId?: string;
};

export function needsGiftNote(item?: GiftNoteItem): boolean {
  const id = item?.photo?._ref;
  if (!item || !id || item.noteAuto === false) return false;
  return !item.note?.trim() || (item.note === item.noteGenerated && item.notePhotoId !== id);
}
