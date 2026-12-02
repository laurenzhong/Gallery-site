import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { Journal } from "./components/Journal";
import { StoryDetail } from "./components/StoryDetail";
import { PageSections } from "./components/GallerySections";
import { validateGalleryContent, type CmsGalleryDocuments, type GalleryContent } from "./lib/galleryContent";
import { cmsJournalQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { adaptPublishedPages } from "./lib/pageContentAdapter";
import { findPublishedStory } from "./lib/routes";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const readingQueryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsJournalQuery(import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));

export function storyDocument(documents: CmsGalleryDocuments, slug: string) {
  const full = validateGalleryContent(documents);
  const entry = findPublishedStory(full.photos, full.photoStories, slug);
  if (!entry) return;
  const photos = [entry.photo, ...(entry.story.relatedPhotos ?? [])];
  const photoStories: GalleryContent["photoStories"] = {};
  const photoMeta: GalleryContent["photoMeta"] = {};
  for (const filename of new Set(photos.map(photo => photo.filename))) {
    const first = full.photoStories[filename]?.[0];
    // The lightbox shows the first published story for this photo, which
    // can differ from the article opened by its explicit slug.
    if (first && first !== entry.story) {
      photoStories[filename] = [{ ...first, relatedPhotos: undefined, richBody: undefined }];
    }
    if (filename === entry.photo.filename) (photoStories[filename] ??= []).push(entry.story);
    if (full.photoMeta[filename]) photoMeta[filename] = full.photoMeta[filename];
  }
  const content: GalleryContent = {
    photos, photoStories, photoMeta, aboutData: full.aboutData,
    siteTitle: full.siteTitle, isLoading: false, source: "cms",
  };
  const markup = renderToStaticMarkup(<><Header currentSection="journal" /><main><StoryDetail {...entry} onOpen={() => {}} /></main></>);
  return { markup, state: { slug, content } };
}

export function readingMarkup(documents: CmsGalleryDocuments, slug: string | null) {
  const { photos, photoStories } = validateGalleryContent(documents);
  if (slug) {
    const entry = findPublishedStory(photos, photoStories, slug);
    if (!entry) return;
    return renderToStaticMarkup(<><Header currentSection="journal" /><main><StoryDetail {...entry} onOpen={() => {}} /></main></>);
  }
  const page = adaptPublishedPages(documents.pageContent ?? [], photos).journal;
  const modules = page?.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  return renderToStaticMarkup(<>
    <Header currentSection="journal" pageTitle="Stories" pageTitleClassName="site-header-page-title" scrollWithPage="always" />
    <main className="journal-main">
      {page?.modulesPosition === "before" && modules}
      <Journal photos={photos} photoStories={photoStories} loading={false} onContentReady={() => {}} />
      {page?.modulesPosition !== "before" && modules}
    </main>
  </>);
}
