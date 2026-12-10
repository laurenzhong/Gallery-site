import { photos as localPhotos, type Photo } from "../data/photos";
import { imageSrcSet, publishedAssetName, sizedImageUrl } from "./imageUrl";
import { photoDeliveryUrl } from "./photoDelivery";
import type { ArchiveGridWebps } from "./publishedPrints";
import { printPath } from "./publishedPrints";

declare const __ARCHIVE_GRID_WEBPS__: ArchiveGridWebps;
const archiveGridWebps = typeof __ARCHIVE_GRID_WEBPS__ === "undefined" ? {} : __ARCHIVE_GRID_WEBPS__;

export type ArchivePhoto = Photo & { hash: string };
type Month = { key: string; label: string; photos: ArchivePhoto[] };
type Year = { label: string; count: number; months: Map<string, Month> };
export type GridSize = { width: number; gap: number };
type Dimensions = Pick<Photo, "width" | "height">;
type ArchiveRow<T extends Dimensions> = { photos: T[]; width: number; height: number };

export const gridSizes = "(max-width: 640px) 54vw, (max-width: 1000px) 33vw, (max-width: 1680px) 22vw, 340px";
export const singleSizes = "(max-width: 640px) min(66vw, 360px), (max-width: 1000px) min(36vw, 360px), 360px";
const gridWidths = [320, 640, 960];
const justifiedWidths = [320, 480, 640, 768, 960, 1200, 1440];

export function archiveImageSrcSet(src: string, justified = true) {
  const sources = imageSrcSet(src, justified ? justifiedWidths : gridWidths);
  const asset = publishedAssetName(src);
  const variants = justified && asset ? archiveGridWebps[asset] : undefined;
  if (!sources) return sources;
  const originalWidth = Number(/-(\d+)x\d+\./.exec(asset ?? "")?.[1]) || 0;
  const avif = asset
    ? [480, 640, 960, 1400].filter(width => !originalWidth || width <= originalWidth)
      .map(width => `${photoDeliveryUrl("/" + printPath(asset, width, "avif"))} ${width}w`)
    : [];
  if (!avif.length && !variants?.length) return sources;
  return [avif.join(", "), sources, ...(variants?.map(({ width, path }) => `${photoDeliveryUrl("/" + path)} ${width}w`) ?? [])]
    .filter(Boolean).join(", ");
}

export function photoRatio(photo: Dimensions) {
  const ratio = photo.width / photo.height;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export function layoutRows<T extends Dimensions>(photos: T[], { width, gap }: GridSize) {
  const targetHeight = Math.min(320, Math.max(Math.min(220, width * 0.64), width * 0.25));
  const rows: ArchiveRow<T>[] = [];
  let row: T[] = [];
  let ratioSum = 0;

  function finishRow(justify: boolean) {
    const gaps = gap * (row.length - 1);
    const fittedHeight = (width - gaps) / ratioSum;
    const height = justify ? fittedHeight : Math.min(targetHeight, fittedHeight);
    rows.push({ photos: row, width: justify ? width : height * ratioSum + gaps, height });
    row = [];
    ratioSum = 0;
  }

  for (const photo of photos) {
    const ratio = photoRatio(photo);
    const nextHeight = (width - gap * row.length) / (ratioSum + ratio);

    if (row.length && nextHeight <= targetHeight) {
      const currentHeight = (width - gap * (row.length - 1)) / ratioSum;
      // Wrap before adding the next photo when the current row is closer to the target height.
      if (currentHeight <= targetHeight * 1.25 && currentHeight - targetHeight < targetHeight - nextHeight) {
        finishRow(true);
      }
    }

    row.push(photo);
    ratioSum += ratio;
    if ((width - gap * (row.length - 1)) / ratioSum <= targetHeight) finishRow(true);
  }

  if (row.length) finishRow(false);
  return rows;
}

export function collectArchive(includeLocal: boolean, cmsPhotos: Photo[] | undefined, snapshot?: ArchivePhoto[]) {
  const originals = new Map<string, ArchivePhoto>();
  if (snapshot) {
    for (const photo of snapshot) {
      if (cmsPhotos && photo.id.startsWith("photo-live-")) continue;
      originals.set(photo.hash, photo);
    }
  }
  for (const photo of cmsPhotos ?? []) {
    if (!photo.hash || (snapshot && !photo.liveVideoUrl)) continue;
    const previous = originals.get(photo.hash);
    // Preserve the published representative of a duplicate original. A Live
    // Photo takes precedence so its motion remains available in the lightbox.
    if (!snapshot && previous && !photo.liveVideoUrl && (previous.liveVideoUrl || previous.id < photo.id)) continue;
    originals.set(photo.hash, { ...photo, hash: photo.hash, capturedAt: __ARCHIVE_CAPTURE_DATES__[photo.hash] ?? photo.capturedAt });
  }
  // Private migration folders are available only in the local preview.
  if (includeLocal && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
    for (const photo of localPhotos) {
      if (!photo.hash) continue;
      const catalogEntry = originals.get(photo.hash);
      originals.set(photo.hash, {
        ...photo, ...catalogEntry, hash: photo.hash, src: photo.src,
        previewSrc: photo.previewSrc, capturedAt: photo.capturedAt ?? catalogEntry?.capturedAt,
      });
    }
  }
  const frames = [...originals.values()].sort((a, b) =>
    (b.capturedAt ?? "").localeCompare(a.capturedAt ?? "") || a.filename.localeCompare(b.filename) || a.hash.localeCompare(b.hash)
  );
  const years = new Map<string, Year>();
  const monthName = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
  for (const photo of frames) {
    const date = photo.capturedAt;
    const label = date?.slice(0, 4) ?? "Undated";
    const key = date?.slice(0, 7) ?? "undated";
    const year = years.get(label) ?? { label, count: 0, months: new Map<string, Month>() };
    const month = year.months.get(key) ?? { key, label: date ? monthName.format(new Date(date + "Z")) : "", photos: [] };
    month.photos.push(photo);
    year.months.set(key, month);
    year.count++;
    years.set(label, year);
  }
  return { frames, years: [...years.values()] };
}

// Start verified first-row images before React constructs the rest of the grid.
export function prepareArchive(photos: Photo[]) {
  const index = collectArchive(false, photos);
  const track = document.getElementById("archive-loading-track") ?? document.querySelector("#archive-years .chronicle-grid");
  const grid = track && { width: track.getBoundingClientRect().width, gap: parseFloat(getComputedStyle(track).columnGap) || 0 };
  const params = new URLSearchParams(location.search);
  const year = index.years.find(item => item.label === params.get("year"));
  const months = (year ? [year] : index.years).flatMap(item => [...item.months.values()]);
  const fragment = location.hash;
  const month = (fragment.startsWith("#month-") && months.find(item => item.key === fragment.slice(7))) || months[0];
  if (grid?.width && month && !params.has("frame")) {
    const row = layoutRows(month.photos, grid)[0];
    for (const photo of row.photos) {
      const link = document.createElement("link");
      link.rel = "preload";
      link.as = "image";
      link.fetchPriority = "high";
      link.imageSizes = `${Math.ceil(row.height * photoRatio(photo))}px`;
      link.imageSrcset = archiveImageSrcSet(photo.src) ?? "";
      link.href = sizedImageUrl(photo.src, 640);
      document.head.append(link);
    }
  }
  return { index, grid: grid || undefined };
}


