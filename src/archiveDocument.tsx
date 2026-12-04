import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import YearArchiveExperiment from "./components/YearArchiveExperiment";
import { DocumentPrintFormats, PageSections } from "./components/GallerySections";
import { adaptCatalog, type CatalogDocuments } from "./lib/galleryContent";
import { cmsCatalogQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { adaptPageContent, adaptPublishedPages } from "./lib/pageContentAdapter";
import type { CmsPageContent } from "./lib/cmsQueries";
import { BalconyPhotoGroup } from "./components/BalconyView";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const queryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsCatalogQuery("archive", import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));

export const archiveHeader = renderToStaticMarkup(
  <Header currentSection="archive" pageTitle={<>Photo <em>archive</em></>} scrollWithPage="always" />
);

export const photographyHeader = renderToStaticMarkup(<Header currentSection="home" scrollWithPage="mobile" nativeMenu />);

export function photographyGallery(home: CmsPageContent, formats: NonNullable<Window["__photographyEntry"]>["formats"]) {
  const sections = adaptPageContent(home, []).sections ?? [];
  const markup = renderToStaticMarkup(
    <DocumentPrintFormats.Provider value={formats}>
      <PageSections sections={sections} onOpen={() => {}} home PhotoGroup={BalconyPhotoGroup} />
    </DocumentPrintFormats.Provider>
  );
  return { sections, markup };
}

export function archiveMarkup(documents: CatalogDocuments, year: string | null, frame: string | null) {
  const catalog = adaptCatalog("archive", documents);
  const page = adaptPublishedPages(catalog.catalogPages ?? [], catalog.photos).archive;
  const modules = page?.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  return renderToStaticMarkup(
    <main>
      {page?.modulesPosition === "before" && modules}
      <YearArchiveExperiment includeLocal={false} justifyRows cmsPhotos={catalog.photos}
        photoMeta={catalog.photoMeta} photoStories={catalog.photoStories} documentSelection={{ year, frame }} showBackToTop />
      {page?.modulesPosition !== "before" && modules}
    </main>
  );
}

export { balconyQueryUrl, balconyDocument } from "./balconyDocument";

export { atlasDocumentMarkup, atlasPinPreloads } from "./atlasDocument";
export { atlasFitOptions, atlasZoomOptions, maxClusterRadius } from "./lib/photoMapMarker";
export const mapQueryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsCatalogQuery("map", import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));
export { readingMarkup, readingQueryUrl } from "./readingDocument";
