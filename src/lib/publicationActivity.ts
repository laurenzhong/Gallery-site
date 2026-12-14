import { sanityReadQueryUrl } from "./cmsQueries.ts";
import { storyPublicationQuery, type StoryPublicationSnapshot } from "./storyPublication.ts";

export function latestPublication(photos: { updatedAt?: string }[], visibleStories: { updatedAt?: string; publishedAt?: string }[], now: number) {
  let latest = 0;
  function consider(value?: string) {
    const at = value && Date.parse(value);
    if (at && at > latest && at <= now) latest = at;
  }
  for (const photo of photos) consider(photo.updatedAt);
  for (const story of visibleStories) {
    consider(story.updatedAt);
    consider(story.publishedAt);
  }
  return latest;
}

export async function readPublication(project: string, dataset: string): Promise<StoryPublicationSnapshot> {
  // Webhooks must not reconcile with an old CDN response after an unpublish.
  const url = new URL(sanityReadQueryUrl(project, dataset, storyPublicationQuery));
  url.hostname = project + ".api.sanity.io";
  const response = await fetch(url, { signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error("Publication index HTTP " + response.status);
  const { result } = await response.json() as { result: StoryPublicationSnapshot };
  if (!Array.isArray(result?.photos) || !Array.isArray(result?.stories)) throw new Error("Invalid publication index");
  return result;
}
