import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { avifPrintPath, galleryImageBase } from "../src/lib/galleryImagePaths.ts";
import { homePrintPath, printPath } from "../src/lib/publishedPrints.ts";
import { imageFilePath, type GalleryImageRelease } from "./gallery-image-release.ts";

export const galleryImageManifestPath = "assets/gallery-image-manifest.json";

async function checkImage(bytes: Buffer, name: string, width?: number) {
  const meta = await sharp(bytes).metadata().catch(() => undefined);
  const expected = name.endsWith(".jpg") ? "jpeg" : name.split(".").at(-1);
  const actual = meta?.format === "heif" && meta.compression === "av1" ? "avif" : meta?.format;
  if (!meta || actual !== expected || (width && meta.width !== width)) {
    throw new Error(`Invalid image format or width for ${name} (received ${actual} ${meta?.width}w)`);
  }
}

export async function galleryImageChecksums(directory: string, keepPublished: (file: string) => boolean = () => false) {
  const files = (await readdir(directory, { recursive: true })).map(file => file.replaceAll("\\", "/"))
    .filter(file => imageFilePath.test(file));
  const result: Record<string, string> = {};
  for (const file of files.sort()) {
    // Existing immutable files keep their published bytes, even if today's
    // local encoder produces a different output. Only inspect new variants.
    if (keepPublished(file)) continue;
    const bytes = await readFile(join(directory, file));
    const width = Number(/\/(?:cover-)?(\d+)[.-][^/]+$/.exec(file)?.[1]);
    await checkImage(bytes, file, width);
    if (file.endsWith("/160.webp") && bytes.length > 8192) {
      console.warn(`Exceeds the 8 KiB inline exhibition preview limit: ${file} (${bytes.length} bytes)`);
    }
    result[file] = createHash("sha256").update(bytes).digest("hex");
  }
  return result;
}

// Check the merged index, not just files in the working directory. A
// missing optional rendition can fall back, a dangling URL cannot.
export async function verifyImageReferences(release: GalleryImageRelease) {
  const { entry, files } = release;
  const requireFile = (path: string) => {
    const key = path.startsWith(galleryImageBase) ? path.slice(galleryImageBase.length) : path;
    if (!files[key]) throw new Error(`Image release references a missing file: ${key}`);
  };
  for (const [asset, widths] of Object.entries(release.prints)) {
    for (const width of widths) requireFile(printPath(asset, width));
  }
  for (const [asset, widths] of Object.entries(release.homeGalleryJpegs)) {
    for (const width of widths) requireFile(printPath(asset, width, "jpg"));
  }
  for (const [asset, widths] of Object.entries(release.archiveAvifs)) {
    for (const width of widths) requireFile(printPath(asset, width, "avif"));
  }
  for (const [asset, widths] of Object.entries(release.printAvifs)) {
    for (const width of widths) requireFile(avifPrintPath(asset, width));
  }
  for (const variants of Object.values(release.archiveGridWebps)) {
    for (const { path } of variants) requireFile(path);
  }
  for (const [asset, variants] of Object.entries(entry.homeFormats)) {
    for (const variant of variants) requireFile(homePrintPath(asset, variant));
  }
  for (const [asset, encoded] of Object.entries(entry.printPreviews)) {
    await checkImage(Buffer.from(encoded, "base64"), asset + "-preview.avif");
  }
  const balcony = entry.balconyImages;
  for (const mirror of [entry.mirror, entry.desktopMirror, balcony.hero, ...balcony.photos]) {
    if (!mirror) continue;
    requireFile(mirror.fallback);
    for (const item of mirror.srcset.split(",")) requireFile(item.trim().split(/\s+/)[0]);
  }
  for (const photo of balcony.photos) requireFile(photo.firstFrameUrl);

  if (entry.mirror && !entry.coverFrame) console.warn("Homepage cover has no smaller inline preview");
  if (entry.coverFrame) {
    if (entry.coverFrame.src !== entry.mirror?.src) throw new Error("Homepage preview does not match its cover");
    const frame = Buffer.from(entry.coverFrame.image, "base64");
    await checkImage(frame, "homepage-preview.webp");
    if (frame.length > 64 * 1024) console.warn(`Large homepage preview: ${frame.length} bytes`);
  }
  if (balcony.firstFrame) {
    if (balcony.hero && balcony.firstFrame.src !== balcony.hero.src) throw new Error("Balcony preview does not match its cover");
    await checkImage(Buffer.from(balcony.firstFrame.image.replace(/^data:image\/avif;base64,/, ""), "base64"), "balcony-preview.avif");
  }
}
