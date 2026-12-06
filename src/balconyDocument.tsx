import { renderToStaticMarkup } from "react-dom/server";
import { BalconyView } from "./components/BalconyView";
import { PageSections } from "./components/GallerySections";
import { Header } from "./components/Header";
import { cmsPublishedPagesQuery, sanityReadQueryUrl } from "./lib/cmsQueries";
import { balconyHeroImage, galleryOriginalSource, imageSrcSet, sizedImageUrl, type BalconyImages } from "./lib/imageUrl";
import { adaptPublishedPages } from "./lib/pageContentAdapter";
import type { PublishedPages } from "./lib/sanity";

const project = import.meta.env.VITE_SANITY_PROJECT_ID;
export const balconyQueryUrl = project && import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable" &&
  sanityReadQueryUrl(project, import.meta.env.VITE_SANITY_DATASET ?? "production", cmsPublishedPagesQuery);

export function balconyDocument(pages: PublishedPages, assets: BalconyImages | null) {
  const page = adaptPublishedPages(pages.pages, []).photobalcony;
  const layout = page?.photobalconyLayout;
  const hero = layout?.heroPhoto;
  if (!hero || !page) return;
  const heroSource = galleryOriginalSource(hero.src);
  const mirror = assets?.hero && galleryOriginalSource(assets.hero.src) === heroSource ? assets.hero : undefined;
  const firstFrame = assets?.firstFrame && galleryOriginalSource(assets.firstFrame.src) === heroSource ? assets.firstFrame : undefined;
  const sources = new Set(layout.chapters?.flatMap(chapter => chapter.galleries.flatMap(g => g.photos.map(p => galleryOriginalSource(p.src)))));
  const photos = new Map(assets?.photos.map(photo => [galleryOriginalSource(photo.src), photo]));
  const galleryMirrors = [];
  const rules = [];
  let inlineBudget = 320 * 1024;
  for (const src of sources) {
    const asset = photos.get(src);
    if (!asset) continue;
    const { firstFrame: image, firstFrameUrl, ...renditions } = asset;
    galleryMirrors.push(renditions);
    // Keep an expanded gallery from making the initial document arbitrarily large.
    const inline = image.length <= inlineBudget;
    if (inline) inlineBudget -= image.length;
    rules.push(".balcony-page button[data-balcony-photo=" + JSON.stringify(src) + "]{background-image:url(" +
      JSON.stringify(inline ? image : firstFrameUrl) + ")}");
  }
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
      <BalconyView layout={layout} photos={[]} coverMirror={mirror} firstFrame={firstFrame} galleryMirrors={galleryMirrors} serverDocument />
      {page.modulesPosition !== "before" && modules}
    </main>
  </>);
  return { preload, markup, mirror, galleryMirrors, baseStyles: rules.join("") };
}
