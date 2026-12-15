import { mapCaptureDate } from "./map-capture-date.mjs";

// Return only timestamps for existing, visible photographs. This index stays
// server-side. An authenticated editor reads the subset via the private job.
const assetQuery = `*[_type == "photo" && isHidden != true && geo.visibility != "private"
  && defined(image.asset._ref) && !defined(capturedLocal)]
  | order(_updatedAt desc)[0...1500]{"assetId": image.asset._ref}`;

export async function mapSearchTimes(query, capture = mapCaptureDate) {
  const rows = await query(assetQuery, {}, "published");
  const times = new Map();
  for (const { assetId } of rows) {
    if (times.has(assetId)) continue;
    const capturedAt = capture({ assetId });
    if (capturedAt) times.set(assetId, capturedAt);
  }
  return Array.from(times, ([assetId, capturedAt]) => ({ assetId, capturedAt }));
}
