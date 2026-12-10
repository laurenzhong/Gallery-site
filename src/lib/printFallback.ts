import { galleryMediaBase } from "./imageUrl";
import { printDirectory } from "./publishedPrints";

export function retryApiPhoto(event: Event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const failed = image.currentSrc || image.src;
  let url: URL;
  try {
    url = new URL(failed, window.location.origin);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin || url.pathname !== "/api/photo-avif") return;
  if (url.searchParams.get("format") === "jpeg") return;
  url.searchParams.set("format", "jpeg");
  event.stopImmediatePropagation();
  image.removeAttribute("srcset");
  image.src = url.pathname + url.search;
}

export function retryPublishedPrint(event: Event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const prefix = window.location.origin + "/" + printDirectory + "/";
  const failed = image.currentSrc || image.src;
  if (!failed.startsWith(prefix)) return;
  const parts = /^([a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp))\/(\d+)\.(jpg|webp|(?:[a-f0-9]{12}\.)?avif)$/i.exec(failed.slice(prefix.length));
  if (!parts) return;
  const [, asset, width, format] = parts;
  const quality = format === "jpg" ? 90 : format.endsWith(".avif") ? 82 : 84;
  const fallback = `${galleryMediaBase}${asset}?w=${width}&q=${quality}&auto=format&fit=max`;
  // Let the component receive onError only if the original delivery path also fails.
  event.stopImmediatePropagation();
  image.removeAttribute("srcset");
  image.src = fallback;
}
