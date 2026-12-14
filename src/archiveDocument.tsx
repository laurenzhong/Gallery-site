import { renderToStaticMarkup } from "react-dom/server";
import { initialGalleryFeatures } from "./lib/useGalleryFeatures";
import { About } from "./components/About";
import { Header } from "./components/Header";
import YearArchiveExperiment from "./components/YearArchiveExperiment";
import { DocumentPrintFormats, PageSections } from "./components/GallerySections";
import { HomepagePhotoLoading } from "./components/GalleryThumbnail";
import { adaptCatalog, toAboutData, toPhoto, type CatalogDocuments } from "./lib/galleryContent";
import { cmsAboutEntryQuery, cmsCatalogQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { adaptPageContent, adaptPublishedPages } from "./lib/pageContentAdapter";
import type { CmsPageContent, CmsPhoto, CmsSiteSettings } from "./lib/cmsQueries";
import { BalconyPhotoGroup } from "./components/BalconyView";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const queryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsCatalogQuery("archive", import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));

export const archiveHeader = renderToStaticMarkup(
  <Header currentSection="archive" pageTitle={<>Photo <em>archive</em></>} scrollWithPage="always" />
);

export const photographyHeader = renderToStaticMarkup(<Header currentSection="home" scrollWithPage="mobile" nativeMenu />);

export function photographySections(home: CmsPageContent) {
  return adaptPageContent(home, []).sections ?? [];
}

export { homeSectionFrames } from "./lib/pageContentAdapter";

export function photographyGallery(sections: ReturnType<typeof photographySections>, formats: NonNullable<Window["__photographyEntry"]>["formats"]) {
  return renderToStaticMarkup(
    <DocumentPrintFormats.Provider value={formats}>
      <HomepagePhotoLoading.Provider value="document">
        <PageSections sections={sections} onOpen={() => {}} home PhotoGroup={BalconyPhotoGroup} />
      </HomepagePhotoLoading.Provider>
    </DocumentPrintFormats.Provider>
  );
}

export function archiveMarkup(documents: CatalogDocuments, year: string | null, frame: string | null) {
  const catalog = adaptCatalog("archive", documents);
  const page = adaptPublishedPages(catalog.catalogPages ?? [], catalog.photos).archive;
  const modules = page?.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  return renderToStaticMarkup(
    <main>
      {page?.modulesPosition === "before" && modules}
      <YearArchiveExperiment includeLocal={false} justifyRows cmsPhotos={catalog.photos}
        settings={initialGalleryFeatures.archiveSettings} clock={initialGalleryFeatures.lightClockSettings}
        photoMeta={catalog.photoMeta} photoStories={catalog.photoStories} documentSelection={{ year, frame }} showBackToTop />
      {page?.modulesPosition !== "before" && modules}
    </main>
  );
}

export { balconyQueryUrl, balconyDocument } from "./balconyDocument";
export { routeEntry, routeHead, fieldGeometry } from "./routeEntryDocument";

export { atlasDocumentMarkup, atlasPinPreloads } from "./atlasDocument";
export { atlasFitOptions, atlasZoomOptions, maxClusterRadius } from "./lib/photoMapMarker";
export const mapQueryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsCatalogQuery("map", import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));
export { loadStoryDocument, readingMarkup, readingQueryUrl, storyMarkup } from "./readingDocument";
export { default as journalCss } from "./components/journal.css?inline";
export { readingCoverFrameUrl } from "./lib/imageUrl";

export const aboutQueryUrl = project && sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production",
  cmsAboutEntryQuery);

export function aboutDocument(entry: { siteSettings: CmsSiteSettings | null; photos: CmsPhoto[] } | null) {
  const aboutData = toAboutData(entry?.siteSettings);
  const photos = entry?.photos?.flatMap((photo) => toPhoto(photo) ?? []) ?? [];
  const markup = renderToStaticMarkup(
    <>
      <Header pageTitle="About" pageTitleClassName="site-header-page-title" />
      <main>
        <About aboutData={aboutData} photos={photos} />
      </main>
    </>,
  );
  const description = [aboutData.name, aboutData.location, aboutData.bio[0]]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 160);
  return {
    markup,
    title: "About " + aboutData.name + " | Queenstown.top",
    description,
  };
}
