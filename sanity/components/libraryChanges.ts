import type { SanityClient } from "sanity";
import { visibilityReviewQuery, type PhotoReferenceSource } from "./photoReferenceSources.ts";

const editableFields = ["pickStatus", "rating", "album", "isHidden", "subjects", "conditions"] as const;
type Field = typeof editableFields[number];
type Values = Partial<Record<Field, unknown>>;
type PhotoValues = Values & { _id: string; _rev: string };
export type LibraryChange = { id: string; before: Values; after: Values };
export type LibraryEntry = {
  label: string;
  count: number;
  timestamp: number;
  changes: LibraryChange[];
};
export type VisibilityRow = PhotoValues & { title?: string; sources: PhotoReferenceSource[] };
const sourceIds = (row: VisibilityRow) => row.sources.map(source => source._id).sort().join("|");
export type PhotoEdits = {
  rating?: number | null;
  pickStatus?: string | null;
  album?: { _type: "reference"; _ref: string } | null;
  isHidden?: boolean;
};

function equalValue(field: Field, left: unknown, right: unknown) {
  if (field === "album") return (left as { _ref?: string })?._ref === (right as { _ref?: string })?._ref;
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

export function makeLibraryChange(row: PhotoValues, values: Values): LibraryChange | undefined {
  const before: Values = {}, after: Values = {};
  for (const field of editableFields) {
    if (!Object.hasOwn(values, field) || equalValue(field, row[field], values[field])) continue;
    before[field] = row[field] ?? null;
    after[field] = values[field] ?? null;
  }
  if (Object.keys(after).length) return { id: row._id, before, after };
}

export async function reviewVisibility(client: SanityClient, ids: string[], signal: AbortSignal) {
  const rows: VisibilityRow[] = [];
  for (let start = 0; start < ids.length; start += 40) {
    rows.push(...await client.fetch<VisibilityRow[]>(visibilityReviewQuery,
      { ids: ids.slice(start, start + 40) }, { perspective: "raw", useCdn: false, signal }));
  }
  if (rows.length !== ids.length) throw new Error("照片数量已变化，请刷新后重新选择。");
  return rows;
}

// Re-read each batch, then use optimistic concurrency on every mutation.
// Undo checks only the affected fields. An unrelated caption edit is preserved.
// Hiding after the preview is stricter: never hide a photo edited since review.
export async function changePhotos(client: SanityClient, ids: string[], edit: PhotoEdits | LibraryChange[],
  reviewed?: VisibilityRow[]) {
  const changes: LibraryChange[] = [], failed: string[] = [], conflicts: string[] = [];
  const undo = Array.isArray(edit) ? new Map(edit.map(change => [change.id, change])) : undefined;
  const expected = reviewed && new Map(reviewed.map(row => [row._id, row]));
  let unchanged = 0;
  const writer = client.withConfig({ useCdn: false });
  for (let start = 0; start < ids.length; start += 40) {
    const group = ids.slice(start, start + 40);
    let rows: PhotoValues[];
    try {
      rows = await writer.fetch<PhotoValues[]>(
        expected ? visibilityReviewQuery :
          '*[_type == "photo" && _id in $ids]{_id, _rev, pickStatus, rating, isHidden, album, subjects, conditions}',
        { ids: group }, { perspective: "raw" },
      );
    } catch {
      failed.push(...group);
      continue;
    }
    const plans: LibraryChange[] = [];
    const tx = writer.transaction();
    const found = new Map(rows.map(row => [row._id, row]));
    for (const id of group) {
      const row = found.get(id);
      if (!row) { failed.push(id); continue; }
      const original = undo?.get(id);
      // Adding a reference on a different document doesn't change the photo's
      // own revision. Check the source set again before applying the preview.
      const preview = expected?.get(id);
      if ((expected && (!preview || row._rev !== preview._rev || sourceIds(preview) !== sourceIds(row as VisibilityRow))) ||
        (undo && (!original || editableFields.some(field =>
          Object.hasOwn(original.after, field) && !equalValue(field, row[field], original.after[field]))))) {
        conflicts.push(id);
        continue;
      }
      const next = makeLibraryChange(row, original ? original.before : edit as PhotoEdits);
      if (!next) { unchanged++; continue; }
      const set = Object.fromEntries(Object.entries(next.after).filter(([, value]) => value !== null));
      const unset = Object.keys(next.after).filter(key => next.after[key as Field] === null);
      tx.patch(id, patch => {
        const guarded = patch.ifRevisionId(row._rev);
        if (Object.keys(set).length) guarded.set(set);
        if (unset.length) guarded.unset(unset);
        return guarded;
      });
      plans.push(next);
    }
    if (!plans.length) continue;
    try {
      await tx.commit();
      changes.push(...plans);
    } catch {
      failed.push(...plans.map(plan => plan.id));
    }
  }
  return { changes, failed, conflicts, unchanged };
}
