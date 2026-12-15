import { normalizeCaptureTime } from "../src/lib/captureTime.ts";

// Match the atlas build. A release can include camera times recovered from
// originals after the checked-in archive was created.
export function mapCaptureIndex(archive, frames, releaseDates = {}) {
  const dates = {};
  function add(hash, raw) {
    const time = normalizeCaptureTime(raw);
    if (time && typeof hash === "string" && /^[a-f0-9]{40}$/.test(hash)) dates[hash] = time;
  }
  for (const { hash, at } of frames) add(hash, at);
  for (const { hash, capturedAt } of archive) add(hash, capturedAt);
  for (const [hash, at] of Object.entries(releaseDates ?? {})) add(hash, at);
  return dates;
}
