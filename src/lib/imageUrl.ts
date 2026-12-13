import { homePrintPath, printDirectory, printPath, type ArchiveGridWebps, type HomePrint } from "./publishedPrints.ts";
import { galleryImageCdnEnabled, originalPhotoUrl, photoDeliveryUrl } from "./photoDelivery.ts";
import { avifPrintPath } from "./galleryImagePaths.ts";

declare const __ARCHIVE_GRID_WEBPS__: ArchiveGridWebps;
const archiveGridWebps = typeof __ARCHIVE_GRID_WEBPS__ === "undefined" ? {} : __ARCHIVE_GRID_WEBPS__;

declare const __PUBLISHED_PRINTS__: Record<string, number[]>;
declare const __HOME_GALLERY_JPEGS__: Record<string, number[]>;
declare const __PRINT_AVIFS__: Record<string, number[]>;
declare const __ARCHIVE_AVIFS__: Record<string, number[]>;
const published: Record<string, number[]> = typeof __PUBLISHED_PRINTS__ === "undefined" ? {} : __PUBLISHED_PRINTS__;
const homeGalleryJpegs: Record<string, number[]> = typeof __HOME_GALLERY_JPEGS__ === "undefined" ? {} : __HOME_GALLERY_JPEGS__;
const printAvifs = typeof __PRINT_AVIFS__ === "undefined" ? {} : __PRINT_AVIFS__;
const archiveAvifs = typeof __ARCHIVE_AVIFS__ === "undefined" ? {} : __ARCHIVE_AVIFS__;
export const archiveAvifWidths = [480, 640, 960, 1400];
export const galleryAssetBase = "https://cdn.sanity.io/images/zj2ik922/production/";
export const galleryMediaBase = "/gallery-media/";
export const galleryDisplayQuery = "?w=2560&q=90&auto=format&fit=max";

export function galleryOriginalSource(src: string) {
  return src.startsWith("https://cdn.sanity.io/images/") && src.endsWith(galleryDisplayQuery)
    ? src.slice(0, -galleryDisplayQuery.length) : src;
}

export function galleryImageUrl(src: string) {
  return src.startsWith(galleryAssetBase) ? photoDeliveryUrl(galleryMediaBase + src.slice(galleryAssetBase.length)) : src;
}

export function sizedImageUrl(src: string, width: number, quality = 82) {
  const print = publishedSize(src, width, quality);
  if (print) return photoDeliveryUrl(print.url);
  return galleryImageUrl(sanityRenditionUrl(src, width, quality));
}

export function readingCoverFrameUrl(asset: string) {
  return sizedImageUrl(galleryAssetBase + asset, 160, 78);
}

export function publishedAssetName(src: string) {
  if (!galleryImageCdnEnabled || !src.startsWith(galleryAssetBase)) return;
  const [asset, query] = src.slice(galleryAssetBase.length).split("?");
  if (published[asset] && (!query || "?" + query === galleryDisplayQuery)) return asset;
}

export function homeFormatSrcSet(src: string, formats?: Record<string, HomePrint[]> | null, extraWidth?: number) {
  if (!galleryImageCdnEnabled || !src.startsWith(galleryAssetBase)) return undefined;
  const asset = src.slice(galleryAssetBase.length).split("?")[0];
  const renditions = formats?.[asset];
  if (!asset || !renditions?.length) return undefined;
  const candidates = renditions.map(rendition => ({
    url: photoDeliveryUrl("/" + homePrintPath(asset, rendition)),
    width: typeof rendition === "number" ? rendition : rendition.width,
  }));
  if (extraWidth && extraWidth <= 1920 && !candidates.some(item => item.width === extraWidth)) {
    const url = avifPhotoUrl(src, extraWidth);
    if (url) candidates.push({ url, width: extraWidth });
  }
  return candidates.map(({ url, width }) => `${url} ${width}w`).join(", ");
}

export function avifPhotoUrl(src: string, width: number) {
  const asset = publishedAssetName(src);
  if (!asset) return undefined;
  const candidate = Math.min(width, 1920);
  if (printAvifs[asset]?.includes(candidate)) return photoDeliveryUrl("/" + avifPrintPath(asset, candidate));
}

export function avifPhotoSrcSet(src: string, widths: number[]) {
  const candidates = [...new Set(widths.map(width => Math.min(width, 1920)))];
  const sources = candidates.flatMap(width => {
    const url = avifPhotoUrl(src, width);
    return url ? [`${url} ${width}w`] : [];
  });
  return sources.length ? sources.join(", ") : undefined;
}

export function archiveAvifUrl(asset: string, width: number) {
  if (archiveAvifs[asset]?.includes(width)) return photoDeliveryUrl("/" + printPath(asset, width, "avif"));
}

// Keep the picture fallback free of AVIF, including on browsers that cannot
// decode an AVIF despite advertising support. Never upscale a partial ladder.
export function coverPrints(src: string) {
  const asset = publishedAssetName(src);
  if (!asset) return;
  const prints = new Map<number, string>();
  const avifs = new Map<number, string>();
  for (const width of [480, 640, 960, 1400, 1920]) {
    const print = publishedSize(src, width, 82);
    if (!print) continue;
    prints.set(print.width, photoDeliveryUrl(print.url));
    const avif = archiveAvifUrl(asset, print.width) ?? (print.width <= 1920 ? avifPhotoUrl(src, print.width) : undefined);
    if (avif) avifs.set(print.width, avif);
  }
  if (!prints.size) return;
  return {
    fallback: serializeCandidates(prints),
    avif: avifs.size === prints.size ? serializeCandidates(avifs) : undefined,
  };
}

// Keep identical URLs across the reading list and detail page. Only offer
// sizes in the release, with the base print as a fallback for missing AVIFs.
export function readingImageSrcSet(src: string, usage: "journal" | "story") {
  const asset = publishedAssetName(src);
  if (!asset) return undefined;
  const sources: string[] = [];
  // Keep the Journal's existing resolution steps, including 2340 for large
  // layouts. The detail page uses higher-quality prints at 1200 and above.
  const widths = usage === "journal" ? [480, 640, 960, 1400, 1920, 2340] : [1200, 1600, 1920];
  const largest = published[asset].at(-1);
  if (largest && largest < widths.at(-1)! && !widths.includes(largest)) widths.push(largest);
  for (const width of widths) {
    const url = archiveAvifUrl(asset, width) ?? (width <= 1920 ? avifPhotoUrl(src, width) : undefined) ??
      (published[asset].includes(width) ? photoDeliveryUrl("/" + printPath(asset, width)) : undefined);
    if (url) sources.push(`${url} ${width}w`);
  }
  return sources.length ? sources.join(", ") : undefined;
}

function publishedSize(src: string, width: number, quality: number) {
  if (quality > 90) return;
  const asset = publishedAssetName(src);
  if (!asset) return;
  const widths = published[asset];
  const originalWidth = Number(/-(\d+)x\d+\./.exec(asset)?.[1]);
  const chosen = widths.find(w => w >= Math.min(width, originalWidth));
  if (chosen && (chosen >= 960 || quality <= 84)) return { width: chosen, url: "/" + printPath(asset, chosen) };
}

export function sanityRenditionUrl(src: string, width: number, quality = 82) {
  if (!src.includes("cdn.sanity.io")) {
    return src;
  }

  try {
    const url = new URL(src);
    url.searchParams.set("w", String(width));
    url.searchParams.set("q", String(quality));
    url.searchParams.set("auto", "format");
    url.searchParams.set("fit", "max");
    return url.toString();
  } catch {
    return src;
  }
}

function imageCandidates(src: string, widths: number[], quality: number | ((width: number) => number), galleryJpegWidths?: readonly number[]) {
  if (!src.includes("cdn.sanity.io")) return undefined;
  const candidates = new Map<number, string>();
  const avifAsset = publishedAssetName(src);
  for (const width of widths) {
    if (avifAsset && width >= archiveAvifWidths[0]) {
      const avifWidth = archiveAvifWidths.find(candidate => candidate >= width);
      const avif = avifWidth && archiveAvifUrl(avifAsset, avifWidth);
      if (avifWidth && avif) {
        candidates.set(avifWidth, avif);
        continue;
      }
    }
    const q = typeof quality === "number" ? quality : quality(width);
    const print = publishedSize(src, width, q);
    candidates.set(print?.width ?? width, print ? photoDeliveryUrl(print.url) : galleryImageUrl(sanityRenditionUrl(src, width, q)));
  }
  const asset = galleryJpegWidths && publishedAssetName(src);
  if (asset && galleryJpegWidths) {
    for (const width of galleryJpegWidths) {
      if (homeGalleryJpegs[asset]?.includes(width)) {
        candidates.set(width, photoDeliveryUrl("/" + printPath(asset, width, "jpg")));
      }
    }
  }
  return candidates;
}

function serializeCandidates(candidates: Map<number, string>) {
  return Array.from(candidates).sort(([a], [b]) => a - b).map(([width, url]) => `${url} ${width}w`).join(", ");
}

export function imageSrcSet(src: string, widths: number[], quality: number | ((width: number) => number) = 82, galleryJpegWidths?: readonly number[]) {
  const candidates = imageCandidates(src, widths, quality, galleryJpegWidths);
  return candidates && serializeCandidates(candidates);
}

export function archiveImageSrcSet(src: string, justified = true) {
  const widths = justified ? [320, 480, 640, 768, 960, 1200, 1440] : [320, 640, 960];
  const candidates = imageCandidates(src, widths, 82);
  if (!candidates) return;
  const asset = publishedAssetName(src);
  if (asset) {
    // The compact grid also needs the 480 and 1400 AVIFs. A larger
    // candidate may already be present after rounding up a smaller size.
    for (const width of archiveAvifWidths) {
      const url = archiveAvifUrl(asset, width);
      if (url) candidates.set(width, url);
    }
    if (justified) {
      for (const { width, path } of archiveGridWebps[asset] ?? []) {
        if (!candidates.has(width)) candidates.set(width, photoDeliveryUrl("/" + path));
      }
    }
  }
  return serializeCandidates(candidates);
}

// The filmstrip normally requests at most 320w. Index decoded prints once
// when opening the dialog, without scanning the whole grid for each button.
export function loadedThumbnailPrints(loaded: readonly string[]) {
  const thumbnails = new Map<string, { src: string; width: number }>();
  const prefix = "/" + printDirectory + "/";
  for (const src of loaded) {
    const path = originalPhotoUrl(src);
    if (!path.startsWith(prefix)) continue;
    const [asset, name] = path.slice(prefix.length).split("/");
    const width = Number(name?.split(".")[0]);
    if (!Number.isInteger(width) || width < 320 || width > 1400 || !published[asset]) continue;
    if ((thumbnails.get(asset)?.width ?? Infinity) <= width) continue;
    if (archiveAvifUrl(asset, width) === src ||
        (published[asset].includes(width) && photoDeliveryUrl("/" + printPath(asset, width)) === src) ||
        archiveGridWebps[asset]?.some(file => file.width === width && photoDeliveryUrl("/" + file.path) === src)) {
      thumbnails.set(asset, { src, width });
    }
  }
  return thumbnails;
}

// A lightbox may reuse only an already loaded rendition with the same image
// transforms. Keep its original URL so the browser can reuse the resource.
export function loadedLightboxImages(src: string, loaded: string[], origin: string) {
  const asset = src.split("?")[0];
  if (!asset.startsWith("https://cdn.sanity.io/images/")) return [];

  const publicAsset = new URL(originalPhotoUrl(galleryImageUrl(asset)), origin).href;
  const candidates: { src: string; width: number; quality: number; detailAvif?: boolean }[] = [];
  for (const candidate of new Set(loaded)) {
    const fallback = originalPhotoUrl(candidate);
    const delivered = fallback === candidate ? candidate : origin + fallback;
    if (delivered.startsWith(origin + "/" + printDirectory + "/")) {
      const name = delivered.slice(delivered.lastIndexOf("/") + 1);
      const width = Number(name.split(".")[0]);
      const filename = asset.slice(galleryAssetBase.length);
      if (Number.isInteger(width) && width > 0 && asset.startsWith(galleryAssetBase) &&
          (!src.includes("?") || src === asset + galleryDisplayQuery) &&
          /^\d+(?:\.[a-f0-9]{12}|\.q75)?\.avif$/.test(name) &&
          delivered === origin + "/" + printDirectory + "/" + filename + "/" + name) {
        // AVIF and JPEG quality numbers are not comparable. Only an exact
        // match in the detail manifest qualifies as a full-size AVIF.
        candidates.push({ src: candidate, width, quality: 0, detailAvif: avifPhotoUrl(src, width) === candidate });
        continue;
      }
      if (publishedAssetName(src) === filename &&
          archiveGridWebps[filename]?.some(file => file.width === width && photoDeliveryUrl("/" + file.path) === candidate)) {
        candidates.push({ src: candidate, width, quality: 0 });
        continue;
      }
      const print = publishedSize(src, width, 82);
      if (print && delivered === origin + print.url) candidates.push({ src: candidate, width, quality: width >= 960 ? 90 : 84 });
      continue;
    }
    if (!delivered.startsWith(publicAsset + "?") && !delivered.startsWith(asset + "?")) continue;
    const url = new URL(delivered);
    const width = Number(url.searchParams.get("w"));
    const quality = Number(url.searchParams.get("q"));
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(quality) || quality < 82 || quality > 100) continue;

    const expected = new URL(sanityRenditionUrl(src, width, quality));
    url.searchParams.sort();
    expected.searchParams.sort();
    if (url.search === expected.search && !url.hash) candidates.push({ src: candidate, width, quality });
  }
  return candidates.sort((a, b) => a.width - b.width || b.quality - a.quality);
}

export type CoverMirror = { type: "image/webp" | "image/avif"; src: string; srcset: string; fallback: string };
export type BalconyChapterImage = CoverMirror & { firstFrameUrl: string; placeholder: string };

export type BalconyImages = {
  hero?: CoverMirror;
  firstFrame?: { src: string; image: string };
  photos: BalconyChapterImage[];
};

export const homeHeroImage = {
  widths: [480, 640, 800, 960, 1200, 1440, 1920, 2400, 2800],
  fallbackWidth: 2400,
  quality: 84,
  sizes: "100vw",
};

export const balconyHeroImage = {
  widths: [480, 640, 800, 960, 1200, 1440, 1600, 1920, 2400],
  fallbackWidth: 1600,
  quality: 82,
};

