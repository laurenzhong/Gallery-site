import type { SanityClient } from "sanity";
import { makeLibraryChange, type LibraryChange } from "./libraryChanges.ts";

type Tags = { subjects?: string[]; conditions?: string[] };
type PhotoTags = Tags & { _id: string; _rev: string };

function planTags(current: Tags, requested: Tags) {
  const changes: Tags = {};
  for (const [field, limit] of [["subjects", 5], ["conditions", 4]] as const) {
    const present = current[field] ?? [];
    const additions = (requested[field] ?? []).filter(value => !present.includes(value));
    if (!additions.length) continue;
    const merged = [...new Set([...present, ...additions])];
    if (merged.length > limit) return { status: "full" } as const;
    changes[field] = merged;
  }
  return Object.keys(changes).length ? { status: "changed", changes } as const : { status: "existing" } as const;
}

export async function addPhotoTags(client: SanityClient, ids: string[], requested: Tags, journal?: LibraryChange[]) {
  const result = { changed: 0, full: 0, existing: 0, failed: [] as string[] };
  const writer = client.withConfig({ useCdn: false });
  for (let start = 0; start < ids.length; start += 40) {
    const group = ids.slice(start, start + 40);
    for (let attempt = 0; ; attempt++) {
      try {
        const photos = await writer.fetch<PhotoTags[]>(
          '*[_type == "photo" && _id in $ids]{_id, _rev, subjects, conditions}', { ids: group }, { perspective: "raw" },
        );
        const plans = photos.map(photo => ({ photo, ...planTags(photo, requested) }));
        const tx = writer.transaction();
        let changes = 0;
        for (const plan of plans) {
          if (plan.status !== "changed") continue;
          tx.patch(plan.photo._id, patch => patch.ifRevisionId(plan.photo._rev).set(plan.changes));
          changes++;
        }
        if (changes) await tx.commit();
        for (const plan of plans) {
          result[plan.status]++;
          if (journal && plan.status === "changed") {
            const change = makeLibraryChange(plan.photo, plan.changes);
            if (change) journal.push(change);
          }
        }
        const found = new Set(photos.map(photo => photo._id));
        result.failed.push(...group.filter(id => !found.has(id)));
        break;
      } catch (error) {
        if (attempt < 2 && (error as { statusCode?: number })?.statusCode === 409) continue;
        result.failed.push(...group);
        break;
      }
    }
  }
  return result;
}
