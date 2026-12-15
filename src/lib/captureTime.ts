import { normalizeCaptureTime } from "./photoMetadata.mjs";

export { normalizeCaptureTime };

export function captureDate(tags: Record<string, unknown>) {
  for (const field of ["DateTimeOriginal", "CreateDate", "ModifyDate"]) {
    const raw = tags[field];
    const dateOnly = typeof raw === "string" && /^\d{4}[:-]\d{2}[:-]\d{2}$/.test(raw.trim());
    const time = normalizeCaptureTime(dateOnly ? `${String(raw).trim()}T00:00:00` : raw);
    if (time) return time.slice(0, 10);
  }
}
