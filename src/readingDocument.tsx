import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { Journal } from "./components/Journal";
import { StoryDetail } from "./components/StoryDetail";
import { PageSections } from "./components/GallerySections";
import { adaptStoryDocument, validateGalleryContent, type CmsGalleryDocuments, type CmsStoryDocument } from "./lib/galleryContent";
import { cmsJournalQuery, cmsStoryDetailQuery, cmsStoryRouteIndexQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { adaptPublishedPages, pagePhotoPlacements, photosForPlacement } from "./lib/pageContentAdapter";
import { findPublishedStory, matchesStorySlug } from "./lib/routes";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
const dataset = import.meta.env.VITE_SANITY_DATASET ?? "production";
const readPages = import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable";
export const readingQueryUrl = project && sanityReadQueryUrl(project, dataset, cmsJournalQuery(readPages));
const storyRouteIndexUrl = project && sanityReadQueryUrl(project, dataset, cmsStoryRouteIndexQuery(readPages));

async function readPublished<T>(url: string | URL, signal: AbortSignal): Promise<T | undefined> {
  const response = await fetch(url, { signal });
  if (response.ok) return (await response.json()).result as T;
}

function storyRouteId(index: CmsGalleryDocuments, slug: string, placements: ReadonlyMap<string, unknown>) {
  const photos = new Map(index.photos.map(photo => [photo.id, photo]));
  const byFilename = new Map<string, { story: CmsGalleryDocuments["stories"][number]; cover: CmsGalleryDocuments["photos"][number] }[]>();
  // Use the same cover grouping and order as the full reading catalogue.
  for (const story of index.stories) {
    const coverId = story.coverPhoto?.id;
    const cover = coverId && placements.has(coverId) ? photos.get(coverId) : undefined;
    if (!story.title || !cover?.filename) continue;
    const group = byFilename.get(cover.filename) ?? [];
    group.push({ story, cover });
    byFilename.set(cover.filename, group);
  }
  for (const stories of byFilename.values()) {
    const match = stories.find(({ story, cover }) => matchesStorySlug(story, slug, cover));
    if (match) return match.story.id;
  }
}

export async function loadStoryDocument(slug: string) {
  if (!project || !storyRouteIndexUrl) return;
  const signal = AbortSignal.timeout(3000);
  const detail = (mode: "slug" | "id", match: string) => {
    const url = new URL(sanityReadQueryUrl(project, dataset, cmsStoryDetailQuery(mode)));
    url.searchParams.set("$match", JSON.stringify(match));
    return readPublished<CmsStoryDocument & { id?: string }>(url, signal);
  };
  const [index, candidate] = await Promise.all([
    readPublished<CmsGalleryDocuments>(storyRouteIndexUrl, signal),
    detail("slug", slug).catch(() => undefined),
  ]);
  if (!index) return;
  const photos = photosForPlacement(index.photos);
  const placements = pagePhotoPlacements(adaptPublishedPages(index.pageContent ?? [], photos), photos, {
    home: index.homepageLayout, balcony: index.photobalconyLayout, hero: index.siteSettings?.heroPhoto,
  });
  const id = storyRouteId(index, slug, placements);
  if (!id) return;
  const selected = candidate?.id === id ? candidate : await detail("id", id);
  if (selected?.id !== id || !selected.stories.some(story => story.id === id)) return;
  return {
    photos: selected.photos,
    stories: selected.stories.filter(story => story.coverPhoto?.id && placements.has(story.coverPhoto.id)),
    siteSettings: selected.siteSettings,
  } satisfies CmsStoryDocument;
}

export function readingMarkup(documents: CmsGalleryDocuments, full = false) {
  const { photos, photoStories } = validateGalleryContent(documents);
  const page = adaptPublishedPages(documents.pageContent ?? [], photos).journal;
  const modules = page?.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  return renderToStaticMarkup(<>
    <Header currentSection="journal" pageTitle="Stories" pageTitleClassName="site-header-page-title" scrollWithPage="always" />
    <main className="journal-main">
      {page?.modulesPosition === "before" && modules}
      <Journal photos={photos} photoStories={photoStories} initialFull={full} loading={false} onContentReady={() => {}} />
      {page?.modulesPosition !== "before" && modules}
    </main>
  </>);
}

export function storyMarkup(documents: CmsStoryDocument, slug: string) {
  const { photos, photoStories } = adaptStoryDocument(documents);
  const entry = findPublishedStory(photos, photoStories, slug);
  if (entry) return renderToStaticMarkup(<><Header currentSection="journal" /><main><StoryDetail {...entry} onOpen={() => {}} /></main></>);
}
