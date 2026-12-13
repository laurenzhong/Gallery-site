import type { Photo } from "../../data/photos";
import { fieldArea, photoKey, type FieldArea } from "./fieldLinks.ts";

export function readerBackTarget() {
  if (!window.document.referrer || window.history.length < 2) return;
  const referrer = new URL(window.document.referrer);
  if (referrer.origin !== window.location.origin) return;
  if (/^\/map\/?$/.test(referrer.pathname)) return "map";
  if (/^\/field-notes\/?$/.test(referrer.pathname) && referrer.searchParams.has("photo")) return "photo";
}

// A print can illustrate several stations. Prefer the one the viewer opened
// from, even if the reader's debounced URL has not caught up to the scroll.
export function readerPhotoReturn(entries: { photos: Photo[] }[], id: string, openedAt?: number) {
  const matches = (photo: Photo) => photo.id === id || photo.legacyId === id;
  const current = openedAt ?? Number(new URLSearchParams(window.location.search).get("stop"));
  const index = entries[current]?.photos.some(matches) ? current : entries.findIndex(entry => entry.photos.some(matches));
  if (index < 0) return;
  return { index, photo: entries[index].photos.find(matches)!, keepPosition: index === openedAt };
}

export function readerVisible() {
  return /^\/field-notes\/?$/.test(window.location.pathname) && !window.document.querySelector("dialog[open]");
}

type ReadingPosition = { area: FieldArea } | { stop: number } | { photo: Photo };

// Reading progress and collection switches share one history entry. The
// lightbox temporarily owns another, with its own URL and return state.
export function replaceReadingPosition(position: ReadingPosition) {
  if (!readerVisible()) return;
  const url = new URL(window.location.href);
  const params = url.searchParams;
  params.delete("stop");
  params.delete("photo");
  if ("area" in position) {
    params.set("area", position.area);
  } else if ("stop" in position) {
    if (params.get("area") !== "maclehose") params.delete("area");
    params.set("stop", String(position.stop));
  } else {
    const area = fieldArea(position.photo);
    if (!area) return;
    params.set("area", area);
    params.set("photo", photoKey(position.photo));
  }
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  return params;
}
