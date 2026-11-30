import { renderToStaticMarkup } from "react-dom/server";
import { BalconyView } from "./components/BalconyView";
import { PageSections } from "./components/GallerySections";
import { Header } from "./components/Header";
import { cmsPublishedPagesQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { balconyHeroImage, imageSrcSet, sizedImageUrl, type CoverMirror } from "./lib/imageUrl";
import { adaptPublishedPages } from "./lib/pageContentAdapter";
import type { PublishedPages } from "./lib/sanity";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const balconyQueryUrl = project && import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable" &&
  sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production", cmsPublishedPagesQuery);

export function balconyDocument(pages: PublishedPages, assets: { hero?: CoverMirror; rails: CoverMirror[] } | null) {
  const page = adaptPublishedPages(pages.pages, []).photobalcony;
  const layout = page?.photobalconyLayout;
  const hero = layout?.heroPhoto;
  if (!hero || !page) return;
  const mirror = assets?.hero?.src === hero.src ? assets.hero : undefined;
  const rows = layout.chapters?.flatMap(chapter => chapter.galleries.filter(g => g.presentation === "portraitRail"));
  const published = new Set(rows?.flatMap(gallery => gallery.photos.map(photo => photo.src)));
  const railMirrors = assets?.rails.filter(thumb => published.has(thumb.src));
  const preload = renderToStaticMarkup(<link rel="preload" as="image" fetchPriority="high"
    type={mirror?.type}
    href={mirror?.fallback ?? sizedImageUrl(hero.src, balconyHeroImage.fallbackWidth, balconyHeroImage.quality)}
    imageSrcSet={mirror?.srcset ?? imageSrcSet(hero.src, balconyHeroImage.widths, balconyHeroImage.quality)}
    imageSizes={balconyHeroImage.sizes} />);
  const modules = page.sections && <PageSections sections={page.sections} onOpen={() => {}} />;
  const markup = renderToStaticMarkup(<>
    <Header currentSection="photobalcony" scrollWithPage="mobile" />
    <main>
      {page.modulesPosition === "before" && modules}
      <BalconyView layout={layout} photos={[]} coverMirror={mirror} railMirrors={railMirrors} serverDocument />
      {page.modulesPosition !== "before" && modules}
    </main>
  </>);
  return { preload, markup, mirror, railMirrors };
}
