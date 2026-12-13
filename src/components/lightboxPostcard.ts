import type { Photo } from "../data/photos";
import { galleryAssetBase, galleryMediaBase, sanityRenditionUrl } from "../lib/imageUrl";

// A cross-origin image can display normally while preventing canvas export.
// Reuse a local print or load an exportable copy without altering the viewer.
async function printable(photo: Photo, visible?: HTMLImageElement | null) {
  const print = sanityRenditionUrl(photo.src, 1400).replace(galleryAssetBase, galleryMediaBase);
  if (visible?.complete && visible.naturalWidth >= 1370 && new URL(visible.currentSrc).origin === location.origin) {
    return visible;
  }
  for (const src of new Set([print, visible?.currentSrc, photo.previewSrc])) {
    if (!src) continue;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = src;
    try {
      await image.decode();
      return image;
    } catch {
      // Fall back to the viewed image if a larger print isn't available.
    }
  }
  throw new Error("Photo unavailable");
}

export async function postcard(photo: Photo, caption: string, visible?: HTMLImageElement | null) {
  const image = await printable(photo, visible);
  const canvas = document.createElement("canvas");
  canvas.width = 1500;
  canvas.height = Math.round(1370 * image.naturalHeight / image.naturalWidth) + 250;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  context.fillStyle = "#f9f6ed";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 65, 65, 1370, canvas.height - 250);
  context.fillStyle = "#20251e";
  context.font = "42px serif";
  context.fillText(photo.title, 65, canvas.height - 98, 980);
  context.font = "25px monospace";
  context.fillText(caption, 65, canvas.height - 48, 985);
  context.font = "italic 40px Georgia";
  context.fillText("Queenstown.top", 1120, canvas.height - 67);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .94));
  if (!blob) throw new Error("Image export failed");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = photo.title + ".jpg";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
