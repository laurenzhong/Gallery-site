import exifr from "exifr";
import { normalizeCaptureTime } from "../src/lib/captureTime.ts";

export { normalizeCaptureTime };

export async function captureTime(input) {
  const fields = await exifr.parse(input, { pick: ["DateTimeOriginal"], reviveValues: false });
  return normalizeCaptureTime(fields?.DateTimeOriginal);
}
