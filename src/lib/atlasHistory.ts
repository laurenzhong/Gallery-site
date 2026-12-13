import type { FieldArea } from "../components/fieldReader/locations";

type Camera = { center: [number, number]; zoom: number };
export type AtlasEntry = {
  photoId: string | null;
  groupIds: string[];
  region: FieldArea | "";
  photos?: Camera;
  walk?: Camera & { id: string | null };
};

// Keep transient groups on this browser entry. Shared links carry only the
// public photo key or route stop and are resolved against today's catalogue.
export function readAtlasEntry(): AtlasEntry | undefined {
  const saved = history.state?.atlas;
  if (!saved || !Array.isArray(saved.groupIds)) return;
  return saved;
}

export function saveAtlasEntry(entry: AtlasEntry, photoKey: string | null) {
  if (location.pathname.replace(/\/$/, "") !== "/map") return;
  const url = new URL(location.href);
  if (photoKey) url.searchParams.set("map-photo", photoKey);
  else url.searchParams.delete("map-photo");
  history.replaceState({ ...history.state, atlas: entry }, "", url);
}
