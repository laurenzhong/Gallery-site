import type { MapSuggestion } from "./mapSuggestionRequest";
import type { Coordinate } from "./photoMapPosition";

export type ReviewPin = { point: Coordinate; name?: string; estimated?: boolean };
export type ReviewSelection = Map<string, { review: MapSuggestion; pin?: ReviewPin }>;

// Selection is a snapshot of the revisions the editor saw. Never fold a new
// result into "select all" or carry a moved pin over to a regenerated job.
// The last selected row is the one being edited on the map.
export function chooseReviews(
  selection: ReviewSelection, matches: ReadonlyMap<string, MapSuggestion>, ids: string[],
) {
  const next: ReviewSelection = new Map();
  for (const id of ids) {
    const review = matches.get(id);
    if (!review?.suggestion || review.status !== "complete" || !review._rev) continue;
    const prior = selection.get(id);
    next.set(id, prior?.review._rev === review._rev && prior.review.runId === review.runId ? prior : { review });
  }
  return next;
}

export function currentReviews(selection: ReviewSelection, matches: ReadonlyMap<string, MapSuggestion>) {
  return [...selection.values()].filter(({ review }) => {
    const live = matches.get(review.photoId);
    return live?.status === "complete" && live._rev === review._rev && live.runId === review.runId;
  });
}

export function adjustReview(selection: ReviewSelection, review: MapSuggestion, pin?: ReviewPin) {
  const row = selection.get(review.photoId);
  if (!row || row.review._rev !== review._rev || row.review.runId !== review.runId) return selection;
  return new Map(selection).set(review.photoId, { review, pin });
}

export function reviewPoint({ review, pin }: { review: MapSuggestion; pin?: ReviewPin }): Coordinate {
  const proposal = review.suggestion!;
  return pin?.point ?? [proposal.latitude, proposal.longitude];
}
