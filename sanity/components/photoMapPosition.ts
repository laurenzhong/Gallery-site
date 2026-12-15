import type { useClient } from "sanity";
import type { MapVisibility } from "./importPolicy";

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

export function validCoordinate(latitude: unknown, longitude: unknown): latitude is number {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

export function parseLocation(value: string | undefined): Coordinate | undefined {
  const match = value?.match(/(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (validCoordinate(first, second)) return [first, second];
  if (validCoordinate(second, first)) return [second, first];
  return undefined;
}

export function photoCoordinate({ geo, location }: Pick<PositionedPhoto, "location" | "geo">): Coordinate | undefined {
  if (typeof geo?.longitude === "number" && validCoordinate(geo.latitude, geo.longitude)) return [geo.latitude, geo.longitude];
  return parseLocation(location);
}

export function displayPrecision(photo: PositionedPhoto): MapVisibility {
  return photo.geo?.visibility ?? (photoCoordinate(photo) ? "exact" : "approximate");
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
) {
  if (point ? !validCoordinate(...point) : choice === "keep" || photos.some(photo => !photoCoordinate(photo))) {
    throw new Error("请在地图上选择有效位置。");
  }
  const targets = new Map(photos.map(photo => [photo._id, photo]));
  if (!targets.size) return;
  const current = await client.fetch<(PositionedPhoto & { _rev: string })[]>(
    '*[_type == "photo" && _id in $ids]{_id, _rev, geo, location, isHidden}',
    { ids: [...targets.keys()] }, { perspective: "raw" },
  );
  const snapshots = new Map(current.map(photo => [photo._id, photo]));
  const selected = [...targets.values()];
  for (let offset = 0; offset < selected.length; offset += 4) {
    const batch: PositionBatch = { saved: new Map(), failed: [], conflicts: [] };
    await Promise.all(selected.slice(offset, offset + 4).map(async photo => {
      const prior = snapshots.get(photo._id);
      if (!prior?._rev || changed(photo, prior)) {
        batch.conflicts.push(photo._id);
        return;
      }
      const visibility = choice === "keep" ? displayPrecision(prior) : choice;
      const [latitude, longitude] = point ?? photoCoordinate(prior)!;
      const geo: Geo = { source: "manual", ...prior.geo, latitude, longitude, visibility };
      if (point) {
        geo.source = visibility === "approximate" ? "estimated" : "manual";
        delete geo.accuracyM;
      }
      try {
        await client.patch(photo._id).ifRevisionId(prior._rev).set({ geo }).commit({ returnDocuments: false });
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
