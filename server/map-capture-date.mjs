import fs from "node:fs";
import { resolve } from "node:path";
import { normalizeCaptureTime } from "../src/lib/photoMetadata.mjs";

let dates;
function archiveTime(assetId) {
  const hash = typeof assetId === "string" &&
    /^image-([a-f0-9]{40})-[1-9]\d*x[1-9]\d*-[a-z0-9]+$/.exec(assetId)?.[1];
  if (!hash) return;
  if (!dates) {
    try {
      dates = JSON.parse(fs.readFileSync(resolve("dist-ssr/photo-capture-dates.json"), "utf8"));
    } catch (error) {
      // Local API development can start before the first site build.
      if (error.code !== "ENOENT") throw error;
      dates = {};
    }
  }
  return normalizeCaptureTime(dates[hash]);
}

export function mapCaptureDate({ assetId, capturedLocal, assetDate, date }) {
  const time = normalizeCaptureTime(capturedLocal) ?? normalizeCaptureTime(assetDate) ?? archiveTime(assetId);
  if (time) return time;
  // A date without a clock can group a day, but cannot establish minute proximity.
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && normalizeCaptureTime(date + "T00:00:00")) {
    return date;
  }
}
