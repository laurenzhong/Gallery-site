import { cmsStoryIndexFields, storyOrder, type CmsPlacementSnapshot } from "./cmsQueries.ts";
import { resolveCmsPlacements } from "./pageContentAdapter.ts";
import { storyIsPlaced } from "./storyVisibility.ts";

export type PublicationStory = {
  id: string;
  title?: string;
  slug?: string;
  updatedAt?: string;
  coverId?: string;
  isHidden?: boolean;
  publishedAt?: string;
  independent?: boolean;
  isPinned?: boolean;
};
export type StoryPublicationSnapshot = CmsPlacementSnapshot & { stories: PublicationStory[] };

// Share the Journal placement projection. One read covers all rows
// without fetching full story bodies or EXIF metadata.
export const storyPublicationFields = `*[_type == "story"] | ${storyOrder} {
    "id": _id, title, "slug": slug.current, "updatedAt": _updatedAt,
    publishedAt, isHidden, independent, isPinned, "coverId": coverPhoto._ref
  }`;

export const storyPublicationQuery = `{
  "stories": ${storyPublicationFields},
  ${cmsStoryIndexFields(true, true)}
}{stories, photos, "settings": siteSettings, "pages": pageContent, "home": homepageLayout, "balcony": photobalconyLayout}`;

const reasons = {
  hidden: "已隐藏",
  scheduled: "定时发布中",
  missingTitle: "缺少标题",
  missingCover: "缺少封面",
  unavailableCover: "封面未发布、已隐藏或不可用",
  unplaced: "封面未被公开页面采用",
  visible: "网站已展示",
};

export function storyPublicationContext(snapshot: StoryPublicationSnapshot, readPages = true) {
  const placements = resolveCmsPlacements(snapshot, readPages);
  const photos = new Map(snapshot.photos.filter(p => p.src && p.title && p.filename).map(p => [p.id, p]));
  return { placements, photos };
}

export function storyPublicationRow(story: PublicationStory, { placements, photos }: ReturnType<typeof storyPublicationContext>, now = Date.now()) {
  const { id, title, slug, coverId, publishedAt, updatedAt } = story;
  const independent = story.independent === true;
  const cover = coverId ? photos.get(coverId) : undefined;
  const status: keyof typeof reasons = story.isHidden ? "hidden"
    : publishedAt && !(Date.parse(publishedAt) <= now) ? "scheduled"
    : !title ? "missingTitle"
    : !coverId ? "missingCover"
    : !cover ? "unavailableCover"
    : !storyIsPlaced(coverId, independent, placements) ? "unplaced" : "visible";
  return {
    id, title: title || "未命名手记", slug, coverId, coverTitle: cover?.title, independent, visible: status === "visible",
    status, reason: status === "visible" && independent ? "独立展示中" : reasons[status], publishedAt, updatedAt,
  };
}

export function storyPublicationIndex(snapshot: StoryPublicationSnapshot, readPages = true, now = Date.now()) {
  const context = storyPublicationContext(snapshot, readPages);
  // The query already follows the Journal order. Exclude unpublished slots
  // before assigning numbers, and keep those numbers when editors filter.
  let position = 0;
  const rows = snapshot.stories.map(story => {
    const row = storyPublicationRow(story, context, now);
    return { ...row, isPinned: story.isPinned === true, position: row.visible ? ++position : null };
  });
  rows.sort((a, b) => Number(b.visible) - Number(a.visible));
  return { context, rows };
}

export function storyPublicationRows(snapshot: StoryPublicationSnapshot, readPages = true, now = Date.now()) {
  return storyPublicationIndex(snapshot, readPages, now).rows;
}
