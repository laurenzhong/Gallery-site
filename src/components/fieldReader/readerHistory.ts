import type { Photo } from "../../data/photos";
import { fieldArea, photoKey, type FieldArea } from "./fieldLinks.ts";

export function canReturnToMap() {
  if (!window.document.referrer || window.history.length < 2) return false;
  const referrer = new URL(window.document.referrer);
  return referrer.origin === window.location.origin && /^\/map\/?$/.test(referrer.pathname);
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
