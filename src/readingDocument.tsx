import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { Journal } from "./components/Journal";
import { StoryDetail } from "./components/StoryDetail";
import { PageSections } from "./components/GallerySections";
import { validateGalleryContent, type CmsGalleryDocuments } from "./lib/galleryContent";
import { cmsJournalQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { adaptPublishedPages } from "./lib/pageContentAdapter";
import { findPublishedStory } from "./lib/routes";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const readingQueryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsJournalQuery(import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));

export function readingMarkup(documents: CmsGalleryDocuments, slug: string | null, journalDocumentMenu = false) {
  const { photos, photoStories } = validateGalleryContent(documents);
  if (slug) {
    const entry = findPublishedStory(photos, photoStories, slug);
    if (!entry) return;
    return renderToStaticMarkup(<><Header currentSection="journal" /><main><StoryDetail {...entry} onOpen={() => {}} /></main></>);
  }
  const page = adaptPublishedPages(documents.pageContent ?? [], photos).journal;
  const modules = page?.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  return renderToStaticMarkup(<>
    <Header currentSection="journal" pageTitle="Stories" pageTitleClassName="site-header-page-title" scrollWithPage="always" journalDocumentMenu={journalDocumentMenu} />
    <main className="journal-main">
      {page?.modulesPosition === "before" && modules}
      <Journal photos={photos} photoStories={photoStories} loading={false} onContentReady={() => {}} />
      {page?.modulesPosition !== "before" && modules}
    </main>
  </>);
}
