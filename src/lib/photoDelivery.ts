/// <reference lib="dom" />

declare const __GALLERY_IMAGE_CDN__: boolean;

export const photoCdnBase = "https://img.queenstown.top/gallery-v1";
const params = typeof window === "undefined" ? undefined : new URLSearchParams(window.location.search);
export const galleryImageCdnEnabled = typeof __GALLERY_IMAGE_CDN__ !== "undefined" && __GALLERY_IMAGE_CDN__ &&
  (typeof window === "undefined" || (window.self === window.top && !window.opener &&
    !["studio-preview", "page-draft", "page-content-preview", "preview"].some(key => params?.has(key))));

export function photoDeliveryUrl(path: string, enabled = galleryImageCdnEnabled) {
  return enabled ? photoCdnBase + path : path;
}

export function originalPhotoUrl(url: string) {
  return url.startsWith(photoCdnBase + "/") ? url.slice(photoCdnBase.length) : url;
}

// The early document script calls this before React or the preload scanner's images finish.
export function retryCdnPhoto(event: Event, prefix: string) {
  const image = event.target;
  const cdn = prefix + "/";
  if (typeof SVGImageElement !== "undefined" && image instanceof SVGImageElement) {
    const href = image.getAttribute("href");
    if (href?.startsWith(cdn)) {
      event.stopImmediatePropagation();
      image.setAttribute("href", href.slice(prefix.length));
    }
    return;
  }
  if (!(image instanceof HTMLImageElement)) return;
  const picture = image.parentElement;
  const sources = picture?.tagName === "PICTURE" ? Array.from(picture.querySelectorAll("source")) : [];
  const candidates = [image, ...sources];
  const selected = image.currentSrc;
  if (selected ? !selected.startsWith(cdn) : !candidates.some(node =>
    node.getAttribute("src")?.startsWith(cdn) || node.getAttribute("srcset")?.includes(cdn))) return;

  event.stopImmediatePropagation();
  for (const node of candidates) {
    const src = node.getAttribute("src");
    const srcset = node.getAttribute("srcset");
    if (src?.startsWith(cdn)) node.setAttribute("src", src.slice(prefix.length));
    if (srcset?.includes(cdn)) node.setAttribute("srcset", srcset.replaceAll(cdn, "/"));
  }
}
