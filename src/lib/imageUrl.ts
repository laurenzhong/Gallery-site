export const galleryAssetBase = "https://cdn.sanity.io/images/zj2ik922/production/";
export const galleryMediaBase = "/gallery-media/";

export function galleryImageUrl(src: string) {
  return src.startsWith(galleryAssetBase) ? galleryMediaBase + src.slice(galleryAssetBase.length) : src;
}

export function sizedImageUrl(src: string, width: number, quality = 82) {
  return galleryImageUrl(sanityRenditionUrl(src, width, quality));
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

export function imageSrcSet(src: string, widths: number[], quality = 82) {
  if (!src.includes("cdn.sanity.io")) return undefined;
  return widths.map((width) => `${sizedImageUrl(src, width, quality)} ${width}w`).join(", ");
}

// A lightbox may reuse only an already loaded rendition with the same image
// transforms. Keep its original URL so the browser can reuse the resource.
export function loadedLightboxImages(src: string, loaded: string[], origin: string) {
  const asset = src.split("?")[0];
  if (!asset.startsWith("https://cdn.sanity.io/images/")) return [];

  const publicAsset = new URL(galleryImageUrl(asset), origin).href;
  const candidates: { src: string; width: number; quality: number }[] = [];
  for (const candidate of new Set(loaded)) {
    if (!candidate.startsWith(publicAsset + "?") && !candidate.startsWith(asset + "?")) continue;
    const url = new URL(candidate);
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

export type BalconyImages = {
  hero?: CoverMirror;
  firstFrame?: { src: string; image: string };
  photos: (CoverMirror & { firstFrame: string; firstFrameUrl: string })[];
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
  sizes: "100vw",
};
