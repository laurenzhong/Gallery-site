import { avifPhotoUrl, sizedImageUrl } from "../../lib/imageUrl";
import frames from "./frames.json";
import type { ArchivePhoto } from "../../lib/yearArchive";

// Only published archive photos can enter the selection.
export type Frame = (typeof frames)[number] & { story?: string; photo: ArchivePhoto; title: string; filename: string; slug: string };
export type OpenFrame = (frame: Frame, selection: readonly Frame[]) => void;
export const catalog = frames;
export const when = (frame: Frame) => frame.at ? frame.at.slice(0, 16).replace("T", " · ") : "日期未录入";

export function thumb(frame: Frame) {
  return sizedImageUrl(frame.photo.src, 480);
}

export function large(frame: Frame) {
  const { src } = frame.photo;
  return { avif: avifPhotoUrl(src, 1400), fallback: sizedImageUrl(src, 1400) };
}
