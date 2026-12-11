import type { BalconyImages } from "../src/lib/imageUrl.ts";
import type { ArchiveGridWebps, HomePrint } from "../src/lib/publishedPrints.ts";

export type ImageMirror = {
  src: string;
  type: string;
  srcset: string;
  fallback: string;
};

export type GalleryImageRelease = {
  schema: 1;
  project: string;
  dataset: string;
  pageContentMode: "stable" | "published";
  files: Record<string, string>;
  prints: Record<string, number[]>;
  homeGalleryJpegs: Record<string, number[]>;
  archiveGridWebps: ArchiveGridWebps;
  archiveAvifs: Record<string, number[]>;
  printAvifs: Record<string, number[]>;
  archiveCaptureDates?: Record<string, string>;
  entry: {
    mirror?: ImageMirror;
    desktopMirror?: ImageMirror;
    coverFrame?: { src: string; image: string };
    printPreviews: Record<string, string>;
    homeFormats: Record<string, HomePrint[]>;
    balconyImages: BalconyImages;
  };
};

export const releaseHash = /^[a-f0-9]{64}$/;
export const imageFilePath = /^assets\/(?:cover-\d+-[a-f0-9]{12}\.(?:avif|jpg|webp)|prints-v1\/[a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp)\/\d+(?:\.(?:[a-f0-9]{12}|q75))?\.(?:avif|jpg|webp))$/i;

export function parseGalleryImageRelease(text: string): GalleryImageRelease {
  const release = JSON.parse(text) as GalleryImageRelease;
  if (release?.schema !== 1 || !release.project || !release.dataset ||
      !["stable", "published"].includes(release.pageContentMode) ||
      !release.prints || !release.homeGalleryJpegs || !release.archiveGridWebps ||
      !release.archiveAvifs || !release.printAvifs || !release.entry?.balconyImages ||
      !release.entry.homeFormats || !release.entry.printPreviews || !release.files) {
    throw new Error("Invalid gallery image release");
  }
  const files = Object.entries(release.files);
  if (!files.length || !files.every(([path, hash]) => imageFilePath.test(path) && releaseHash.test(hash))) {
    throw new Error("Gallery image release contains invalid files");
  }
  return release;
}
