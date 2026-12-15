import { useEffect, useRef } from "react";
import type { SanityClient } from "sanity";
import type { MapSuggestion } from "./mapSuggestionRequest";

export function usePendingMapPhotos(
  client: SanityClient, tasks: ReadonlyMap<string, MapSuggestion>,
  photos: readonly { _id: string }[], loading: boolean, loadMissing: (ids: string[]) => Promise<void>,
) {
  const session = useRef<{ client: SanityClient; runs: Map<string, string> } | null>(null);
  useEffect(() => {
    if (loading || !tasks.size) return;
    if (session.current?.client !== client) session.current = { client, runs: new Map() };
    const { runs } = session.current;
    const loaded = new Set(photos.map(photo => photo._id));
    const missing = new Map<string, string>();
    for (const [id, task] of tasks) {
      if (task.status !== "complete" || loaded.has(id) || runs.get(id) === task.runId) continue;
      // Remember empty results too. A deleted photo can leave its task behind.
      runs.set(id, task.runId);
      missing.set(id, task.runId);
    }
    if (!missing.size) return;
    void loadMissing([...missing.keys()]).catch(() => {
      // Permit retry on refresh without invalidating a newer request.
      for (const [id, run] of missing) if (runs.get(id) === run) runs.delete(id);
    });
  }, [client, tasks, photos, loading, loadMissing]);
}
