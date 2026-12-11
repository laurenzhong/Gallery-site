/// <reference lib="dom" />

import mirroredFiles from "../data/bunnyMirror.json" with { type: "json" };
import { galleryImageBase, galleryImageCdn, galleryImageFile } from "./galleryImagePaths.ts";

declare const __GALLERY_IMAGE_CDN__: boolean;
declare const __GALLERY_IMAGE_RELEASE__: boolean;

export const photoCdnBase = galleryImageCdn;
const mediaBase = photoCdnBase + "/gallery-media/";
const liveAssets = photoCdnBase + "/";
const files: Record<string, string[]> = mirroredFiles;
const edition = "release-20261204";
const editionFiles = new Set(files[edition]);
export const deliveryPrefixes: [string, string][] = [
  [photoCdnBase + "/" + edition + "/assets/", "/assets/"],
  [photoCdnBase + "/assets/", "/assets/"],
  [mediaBase, "/gallery-media/"],
  [liveAssets, "/assets/"],
];
const params = typeof window === "undefined" ? undefined : new URLSearchParams(window.location.search);
export const galleryImageCdnEnabled = typeof __GALLERY_IMAGE_CDN__ !== "undefined" && __GALLERY_IMAGE_CDN__ &&
  (typeof window === "undefined" || (window.self === window.top && !window.opener &&
    !["studio-preview", "page-draft", "page-content-preview", "preview"].some(key => params?.has(key))));

export function photoDeliveryUrl(path: string, enabled = galleryImageCdnEnabled) {
  if (!enabled) return path;
  if (path.startsWith("/gallery-media/")) return mediaBase + path.slice("/gallery-media/".length);
  if (!path.startsWith("/assets/")) return path;
  const relative = path.slice("/assets/".length);
  if (relative.startsWith("prints-v1/") && typeof __GALLERY_IMAGE_RELEASE__ !== "undefined" && __GALLERY_IMAGE_RELEASE__) {
    return galleryImageFile(path.slice(1));
  }
  if (editionFiles.has(relative)) return photoCdnBase + "/" + edition + path;
  const print = /^prints-v1\/([^/]+)\/([^/?]+)$/.exec(relative);
  const stored = print ? files[print[1]]?.includes(print[2]) : files[""].includes(relative);
  return stored ? photoCdnBase + path : liveAssets + relative;
}

export function originalPhotoUrl(url: string) {
  if (url.startsWith(galleryImageBase)) return "/" + url.slice(galleryImageBase.length);
  for (const [remote, local] of deliveryPrefixes) {
    if (url.startsWith(remote)) return local + url.slice(remote.length);
  }
  return url;
}

// The early document script calls this before React or the preload scanner's images finish.
export function retryCdnPhoto(event: Event, prefixes: [string, string][], externalImages: string) {
  const image = event.target;
  const restore = (value: string) => {
    for (const [remote, local] of prefixes) value = value.replaceAll(remote, local);
    return value;
  };
  if (typeof SVGImageElement !== "undefined" && image instanceof SVGImageElement) {
    const href = image.getAttribute("href");
    if (href && restore(href) !== href) {
      event.stopImmediatePropagation();
      image.setAttribute("href", restore(href));
    }
    return;
  }
  if (!(image instanceof HTMLImageElement)) return;
  const picture = image.parentElement;
  const sources = picture?.tagName === "PICTURE" ? Array.from(picture.querySelectorAll("source")) : [];
  const candidates = [image, ...sources];
  const selected = image.currentSrc;
  if (selected?.startsWith(externalImages)) {
    // A cover's img already carries the responsive Sanity fallback.
    if (!image.src.startsWith(externalImages)) {
      for (const source of sources) {
        if (source.srcset.includes(externalImages)) source.removeAttribute("srcset");
      }
    }
    return;
  }
  if (selected ? restore(selected) === selected : !candidates.some(node =>
    ["src", "srcset"].some(key => {
      const value = node.getAttribute(key);
      return value && restore(value) !== value;
    }))) return;

  event.stopImmediatePropagation();
  for (const node of candidates) {
    const src = node.getAttribute("src");
    const srcset = node.getAttribute("srcset");
    if (src && restore(src) !== src) node.setAttribute("src", restore(src));
    if (srcset && restore(srcset) !== srcset) node.setAttribute("srcset", restore(srcset));
  }
}
