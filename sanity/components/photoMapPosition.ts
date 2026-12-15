import type { useClient } from "sanity";
import { photoCoordinate, validCoordinate } from "../../src/lib/photoMetadata.mjs";
import type { MapVisibility } from "./importPolicy";
import { matchingSuggestion, type MapSuggestion, type MapCandidate } from "./mapSuggestionRequest.ts";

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

export type PositionBatch = { saved: Map<string, Geo>; failed: string[]; conflicts: string[] };

// Check the fields that the editor saw, then guard each individual write. A change
// to an unrelated field (e.g. adding to an album) should not block positioning.
function changed(before: PositionedPhoto, after: PositionedPhoto) {
  return Boolean(before.isHidden) !== Boolean(after.isHidden) || (before.location ?? "") !== (after.location ?? "") ||
    (["latitude", "longitude", "visibility", "source", "accuracyM"] as const)
      .some(key => (before.geo?.[key] ?? null) !== (after.geo?.[key] ?? null));
}

type PhotoSnapshot = MapCandidate & { _rev: string };
type PositionEntry = { photo: PositionedPhoto; review?: MapSuggestion; point?: Coordinate; estimated?: boolean; expectedAsset?: string };
type SuggestionEntry = PositionEntry & { review: MapSuggestion; point: Coordinate };

function validReview(id: string, review?: MapSuggestion) {
  return review?.status === "complete" && review.photoId === id && review._id === "drafts.ai-map-" + id &&
    review._rev && review.runId && review.suggestion && validCoordinate(review.suggestion.latitude, review.suggestion.longitude);
}

export async function savePhotoPositions(
  client: Client, photos: PositionedPhoto[], point: Coordinate | undefined, choice: PrecisionChoice,
  progress: (batch: PositionBatch) => void,
  review?: MapSuggestion,
  estimated?: boolean,
) {
  if (point ? !validCoordinate(...point) : choice === "keep" || photos.some(photo => !photoCoordinate(photo))) {
    throw new Error("请在地图上选择有效位置。");
  }
  const targets = new Map(photos.map(photo => [photo._id, photo]));
  if (!targets.size) return;
  if (review && (!point || targets.size !== 1 || !validReview(photos[0]._id, review))) {
    throw new Error("请逐张确认照片的位置建议。");
  }
  await savePositions(client, [...targets.values()].map(photo => ({ photo, point, review, estimated })), choice, progress);
}

export async function saveMapSuggestions(
  client: Client, items: SuggestionEntry[], choice: PrecisionChoice, progress: (batch: PositionBatch) => void,
) {
  // Missing or duplicate suggestions must never fall back to a manual write.
  const targets = new Map<string, SuggestionEntry>();
  const conflicts = new Set<string>();
  for (const item of items) {
    const id = item.photo._id;
    if (targets.has(id) || !validReview(id, item.review) || !item.point || !validCoordinate(...item.point)) {
      conflicts.add(id);
    }
    targets.set(id, item);
  }
  if (conflicts.size) {
    for (const id of conflicts) targets.delete(id);
    progress({ saved: new Map(), failed: [], conflicts: [...conflicts] });
  }
  await savePositions(client, [...targets.values()], choice, progress);
}

// Visual search can cover a subset of the selection. Only previewed points
// are eligible, bound to the photograph and image the editor actually saw.
export async function saveShootingPositions(
  client: Client, photos: MapCandidate[], pins: ReadonlyMap<string, { point: Coordinate; estimated?: boolean }>,
  choice: PrecisionChoice, progress: (batch: PositionBatch) => void,
) {
  const entries = photos.flatMap(photo => {
    const pin = pins.get(photo._id);
    if (!pin) return [];
    if (!photo.assetId || !validCoordinate(...pin.point)) throw Error("照片或机位无效。");
    return [{ photo, point: pin.point, estimated: pin.estimated, expectedAsset: photo.assetId }];
  });
  if (!entries.length || entries.length !== pins.size) throw Error("选中的照片已变化，请重新核对。");
  await savePositions(client, entries, choice, progress);
}

async function readPositions(client: Client, entries: PositionEntry[]) {
  const ids = entries.flatMap(({ photo, review }) =>
    review ? [photo._id, "drafts." + photo._id, review._id] : [photo._id]);
  const rows = await client.fetch<(PhotoSnapshot | MapSuggestion)[]>(
    `*[_id in $ids && _type in ["photo","photoLocationRequest"]]{
      _id, _rev, date, capturedLocal,
      _type == "photo" => {geo, location, isHidden, aiEnabled, "assetId": image.asset._ref},
      _type == "photoLocationRequest" => {photoId, assetId, status, runId, suggestion}
    }`,
    { ids }, { perspective: "raw", useCdn: false },
  );
  const photos = new Map<string, PhotoSnapshot>();
  const tasks = new Map<string, MapSuggestion>();
  for (const row of rows) {
    if ("photoId" in row) tasks.set(row._id, row);
    else photos.set(row._id, row);
  }
  return { photos, tasks };
}

function currentReview(photo: PhotoSnapshot, draft: PhotoSnapshot | undefined, review: MapSuggestion, task?: MapSuggestion) {
  return task?.status === "complete" && task._rev === review._rev && task.runId === review.runId &&
    task.suggestion?.latitude === review.suggestion?.latitude && task.suggestion?.longitude === review.suggestion?.longitude &&
    matchingSuggestion(photo, task) && matchingSuggestion(photo, review) &&
    (!draft || (draft._rev && !changed(photo, draft) && matchingSuggestion({ ...draft, _id: photo._id }, task)));
}

async function savePositions(
  client: Client, entries: PositionEntry[], choice: PrecisionChoice, progress: (batch: PositionBatch) => void,
) {
  for (let start = 0; start < entries.length; start += 40) {
    const group = entries.slice(start, start + 40);
    let snapshots;
    try {
      snapshots = await readPositions(client, group);
    } catch {
      progress({ saved: new Map(), failed: group.map(item => item.photo._id), conflicts: [] });
      continue;
    }
    const { photos, tasks } = snapshots;
    for (let offset = 0; offset < group.length; offset += 4) {
      const batch: PositionBatch = { saved: new Map(), failed: [], conflicts: [] };
      await Promise.all(group.slice(offset, offset + 4).map(async ({ photo, point, review, estimated, expectedAsset }) => {
        const prior = photos.get(photo._id);
        const draft = photos.get("drafts." + photo._id);
        if (!prior?._rev || changed(photo, prior) || (expectedAsset && prior.assetId !== expectedAsset) ||
          (review && !currentReview(prior, draft, review, tasks.get(review._id)))) {
          batch.conflicts.push(photo._id);
          return;
        }
        const visibility = choice === "keep" ? displayPrecision(prior) : choice;
        const [latitude, longitude] = point ?? photoCoordinate(prior)!;
        const geo: Geo = { source: "manual", ...prior.geo, latitude, longitude, visibility };
        if (point) {
          const unchangedSuggestion = review?.suggestion?.latitude === latitude && review?.suggestion?.longitude === longitude;
          geo.source = estimated || unchangedSuggestion || visibility === "approximate" ? "estimated" : "manual";
          delete geo.accuracyM;
        }
        try {
          if (review) {
            // Each suggestion and its photograph succeed or conflict independently.
            const transaction = client.transaction()
              .patch(photo._id, patch => patch.ifRevisionId(prior._rev).set({ geo }));
            if (draft) transaction.patch(draft._id, patch => patch.ifRevisionId(draft._rev).set({ geo }));
            await transaction.patch(review._id, patch => patch.ifRevisionId(review._rev).set({ status: "accepted" }).unset(["suggestion", "reason"]))
              .commit({ returnDocuments: false });
          } else {
            await client.patch(photo._id).ifRevisionId(prior._rev).set({ geo }).commit({ returnDocuments: false });
          }
          batch.saved.set(photo._id, geo);
        } catch (error) {
          if (error && typeof error === "object" && "statusCode" in error && (error.statusCode === 409 || error.statusCode === 404)) {
            batch.conflicts.push(photo._id);
          } else batch.failed.push(photo._id);
        }
      }));
      progress(batch);
    }
  }
}
