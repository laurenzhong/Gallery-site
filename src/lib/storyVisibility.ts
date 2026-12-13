import type { PhotoStory } from "../data/stories.ts";

// Independence bypasses only placement. Availability and timing still apply.
export function storyIsPlaced(coverId: string | undefined, independent: boolean | undefined, placements: { has(id: string): boolean }) {
  return !!coverId && (independent === true || placements.has(coverId));
}

type StoryOrder = Pick<PhotoStory, "isPinned" | "pinOrder" | "orderRank" | "publishedAt">;

export function compareStories(a: StoryOrder, b: StoryOrder) {
  const pinned = Number(b.isPinned === true) - Number(a.isPinned === true);
  if (pinned) return pinned;
  if (a.isPinned && b.isPinned) {
    const priority = (a.pinOrder ?? 100) - (b.pinOrder ?? 100);
    if (priority) return priority;
  }
  if (a.orderRank && b.orderRank && a.orderRank !== b.orderRank) return a.orderRank.localeCompare(b.orderRank);
  if (!!a.orderRank !== !!b.orderRank) return a.orderRank ? -1 : 1;
  return (Date.parse(b.publishedAt ?? "") || 0) - (Date.parse(a.publishedAt ?? "") || 0);
}
