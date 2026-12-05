import type { Photo } from "./data/photos";
import type { HomePublication } from "./lib/cmsQueries";
import { validateGalleryContent } from "./lib/galleryContent";
import { lightboxImageSources } from "./lib/imageUrl";
import { photoSlug } from "./lib/routes";

export type PhotoEntry = {
  photo: Photo;
  hasStory: boolean;
  image: ReturnType<typeof lightboxImageSources> & { sizes: string };
};

export function photoDocumentEntries(publication: HomePublication): Map<string, PhotoEntry> {
  const content = validateGalleryContent({
    photos: publication.photos,
    stories: publication.notes.stories,
    photobalconyLayout: publication.notes.balconyPlacements,
    homepageLayout: publication.homepageLayout,
    pageContent: publication.publication.pages,
    siteSettings: null,
  });
  const published = new Set(publication.photos.map(photo => photo.id));
  const entries = new Map<string, PhotoEntry>();
  for (const photo of content.photos) {
    const slug = photoSlug(photo);
    if (!published.has(photo.id) || entries.has(slug) || !(photo.width > 0 && photo.height > 0)) continue;
    const hasStory = Boolean(content.photoStories[photo.filename]?.length);
    const ratio = Number((photo.width / photo.height).toFixed(6));
    // Choose the initial rendition from the dialog's viewport-dependent photo frame.
    const mobile = `min(calc(100vw - 36px), calc(clamp(260px, 54vh, 420px) * ${ratio}))`;
    const tablet = `min(calc(100vw - 80px), calc(max(300px, 52vh) * ${ratio}))`;
    const desktopWidth = `min(1440px, calc(100vw - 2 * clamp(16px, 3vw, 36px))) - 4px - 2 * clamp(54px, 6vw, 92px)`;
    const desktop = `min(calc(${desktopWidth}${hasStory ? ' - 280px - clamp(24px, 4vw, 56px)' : ''}), calc(clamp(260px, 47vh, 520px) * ${ratio}))`;
    entries.set(slug, { photo, hasStory, image: { ...lightboxImageSources(photo.src),
      sizes: `(max-width: 640px) ${mobile}, (max-width: 1000px) ${tablet}, ${desktop}` } });
  }
  return entries;
}
