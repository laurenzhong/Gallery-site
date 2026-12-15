import type { useClient } from "sanity";
import { photoCoordinate, validCoordinate } from "../../src/lib/photoMetadata.mjs";
import type { MapVisibility } from "./importPolicy";
import type { MapSuggestion, MapCandidate } from "./mapSuggestionRequest";

type Client = ReturnType<typeof useClient>;
export type Coordinate = [number, number];
export type Geo = {
  latitude?: number;
  longitude?: number;
  source?: "exif" | "manual" | "estimated";
  visibility?: MapVisibility;
  accuracyM?: number;
};
export type PositionedPhoto = { _id: string; geo?: Geo; location?: string; isHidden?: boolean };
export type PrecisionChoice = MapVisibility | "keep";

export { parseLocation, photoCoordinate, validCoordinate } from "../../src/lib/photoMetadata.mjs";

export function displayPrecision(photo: PositionedPhoto): MapVisibility {
  return photo.geo?.visibility ?? "exact";
}

export function reusablePoint(photo: PositionedPhoto): Coordinate | undefined {
  const point = photoCoordinate(photo);
  if (!point || photo.isHidden || photo.geo?.visibility === "private") return;
  return photo.geo?.visibility === "approximate"
    ? [Number(point[0].toFixed(2)), Number(point[1].toFixed(2))] : point;
}

type PositionBatch = { saved: Map<string, Geo>; failed: string[]; conflicts: string[] };

// Check the fields that the editor saw, then guard each individual write. A change
// to an unrelated field (e.g. adding to an album) should not block positioning.
function changed(before: PositionedPhoto, after: PositionedPhoto) {
  return Boolean(before.isHidden) !== Boolean(after.isHidden) || (before.location ?? "") !== (after.location ?? "") ||
    (["latitude", "longitude", "visibility", "source", "accuracyM"] as const)
      .some(key => (before.geo?.[key] ?? null) !== (after.geo?.[key] ?? null));
}

export async function savePhotoPositions(
  client: Client, photos: PositionedPhoto[], point: Coordinate | undefined, choice: PrecisionChoice,
  progress: (batch: PositionBatch) => void,
  review?: MapSuggestion,
) {
  if (point ? !validCoordinate(...point) : choice === "keep" || photos.some(photo => !photoCoordinate(photo))) {
    throw new Error("请在地图上选择有效位置。");
  }
  const targets = new Map(photos.map(photo => [photo._id, photo]));
  if (!targets.size) return;
  if (review && (!point || targets.size !== 1 || !targets.has(review.photoId) ||
    review.status !== "complete" || !review._rev || !review.suggestion || review._id !== "drafts.ai-map-" + review.photoId)) {
    throw new Error("请逐张确认照片的位置建议。");
  }
  const current = await client.fetch<(MapCandidate & { _rev: string })[]>(
    '*[_type == "photo" && _id in $ids]{_id, _rev, geo, location, isHidden, date, capturedLocal, aiEnabled, "assetId":image.asset._ref}',
    { ids: review ? [review.photoId, "drafts." + review.photoId] : [...targets.keys()] }, { perspective: "raw" },
  );
  const snapshots = new Map(current.map(photo => [photo._id, photo]));
  const selected = [...targets.values()];
  for (let offset = 0; offset < selected.length; offset += 4) {
    const batch: PositionBatch = { saved: new Map(), failed: [], conflicts: [] };
    await Promise.all(selected.slice(offset, offset + 4).map(async photo => {
      const prior = snapshots.get(photo._id);
      if (!prior?._rev || changed(photo, prior) || (review && current.some(item =>
        !item._rev || changed(prior, item) || item.aiEnabled === false || photoCoordinate(item) || item.assetId !== review.assetId ||
        (item.date ?? "") !== (review.date ?? "") || (item.capturedLocal ?? "") !== (review.capturedLocal ?? "")))) {
        batch.conflicts.push(photo._id);
        return;
      }
      const visibility = choice === "keep" ? displayPrecision(prior) : choice;
      const [latitude, longitude] = point ?? photoCoordinate(prior)!;
      const geo: Geo = { source: "manual", ...prior.geo, latitude, longitude, visibility };
      if (point) {
        const unchangedSuggestion = review?.suggestion?.latitude === latitude && review?.suggestion?.longitude === longitude;
        geo.source = unchangedSuggestion || visibility === "approximate" ? "estimated" : "manual";
        delete geo.accuracyM;
      }
      try {
        if (review) {
          // A stale or dismissed suggestion must not change the photograph.
          const transaction = client.transaction()
            .patch(photo._id, patch => patch.ifRevisionId(prior._rev).set({ geo }));
          // Keep a matching draft in sync without publishing its other edits.
          const draft = snapshots.get("drafts." + photo._id);
          if (draft) transaction.patch(draft._id, patch => patch.ifRevisionId(draft._rev).set({ geo }));
          await transaction.patch(review._id, patch => patch.ifRevisionId(review._rev).set({ status: "accepted" }).unset(["suggestion", "reason"]))
            .commit({ returnDocuments: false });
        } else {
          await client.patch(photo._id).ifRevisionId(prior._rev).set({ geo }).commit({ returnDocuments: false });
        }
        batch.saved.set(photo._id, geo);
      } catch (error) {
        if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 409) {
          batch.conflicts.push(photo._id);
        } else batch.failed.push(photo._id);
      }
    }));
    progress(batch);
  }
}
