import { useEffect, useMemo, useState } from "react";
import type { Photo } from "../data/photos";
import { type CmsPageContent } from "./cmsQueries";
import { toReferencedPhoto } from "./galleryContent";
import type { HomepageContentSection } from "./homepageLayout";
import { storyIsPlaced } from "./storyVisibility";
import { adaptPageContent, adaptPublishedPages, pagePhotoPlacements, sectionPhotoReferences, type AdaptedPages } from "./pageContentAdapter";
import { fetchPublishedPages, isSanityConfigured } from "./sanity";
import type { StudioPreview } from "./studioPreview";

export type PageContentPreviewState = {
  pages: AdaptedPages;
  publishedHomeHero?: Pick<Photo, "src" | "width" | "height"> | null;
  storyCoverIds?: string[];
  publishedHomeGallery?: HomepageContentSection[];
  isLoading: boolean;
  error?: string;
};

const emptyState: PageContentPreviewState = {
  pages: {},
  publishedHomeHero: null,
  isLoading: false,
};

function getPublishedHomeHero(home: CmsPageContent | undefined) {
  const reference = !home?.heroPhoto?.isHidden ? home?.heroPhoto : undefined;
  if (!reference) return null;

  // References outside the public photo catalog need the full gallery lookup.
  if (!reference.src || !reference.title || !reference.filename || reference.categoryIsVisible === false) {
    return undefined;
  }
  return { src: reference.src, width: reference.width || 1, height: reference.height || 1 };
}

function getPublishedHomeGallery(home: CmsPageContent) {
  const sections = (home.photoModules ?? home.sections ?? []).filter((section) => section.isVisible !== false);
  if (sections.some((section) => section.type === "gallerySlot" && section.sourceMode === "category")) return undefined;

  // Manual sections can render from their published references before the full catalog arrives.
  const galleryPhotos = new Map<string, Photo>();
  for (const reference of sections.flatMap(sectionPhotoReferences)) {
    if (!reference?.id || reference.isHidden || galleryPhotos.has(reference.id)) continue;
    if (!reference.src || reference.categoryIsVisible === false) return undefined;
    const photo = toReferencedPhoto(reference);
    if (!photo) return undefined;
    galleryPhotos.set(photo.id, photo);
  }

  const photos = [...galleryPhotos.values()];
  return adaptPageContent(home, photos).sections;
}

type PublishedPagesResult = { storyCoverIds?: string[]; independentCoverIds?: string[]; documents?: CmsPageContent[]; error?: string };

export function usePageContentPreview(
  enabled: boolean,
  photos: Photo[],
  studioPreview?: StudioPreview,
  publishedPages?: PublishedPagesResult,
): PageContentPreviewState {
  const shouldFetch = enabled && !studioPreview && !publishedPages && isSanityConfigured();
  const [result, setResult] = useState<PublishedPagesResult>();

  useEffect(() => {
    if (!shouldFetch) {
      setResult(undefined);
      return;
    }

    let isMounted = true;

    fetchPublishedPages()
      .then(({ pages, storyCoverIds, independentCoverIds }) => {
        if (isMounted) setResult({ documents: pages, storyCoverIds, independentCoverIds });
      })
      .catch((error: unknown) => {
        if (!isMounted) return;
        setResult({
          error: error instanceof Error ? error.message : "Failed to load page content preview",
        });
      });

    return () => {
      isMounted = false;
    };
  }, [shouldFetch]);

  const published = publishedPages ?? result;
  const documents = studioPreview ? studioPreview.documents?.pageContent : published?.documents;
  const error = studioPreview ? studioPreview.error : published?.error;
  return useMemo(() => {
    if (!enabled || !isSanityConfigured()) return emptyState;
    if (!documents) {
      return error === undefined ? { pages: {}, isLoading: true } : { ...emptyState, error };
    }

    const pages = adaptPublishedPages(documents, photos);
    if (studioPreview) return { ...emptyState, pages };
    const placements = published?.storyCoverIds && pagePhotoPlacements(pages, undefined, {});
    const home = documents.findLast((document) => document.pageKey === "home");
    return {
      pages,
      storyCoverIds: placements && published?.storyCoverIds?.filter(id => storyIsPlaced(id, published.independentCoverIds?.includes(id), placements)),
      publishedHomeHero: getPublishedHomeHero(home),
      publishedHomeGallery: home ? getPublishedHomeGallery(home) : undefined,
      isLoading: false,
    };
  }, [enabled, documents, error, photos, studioPreview, published?.storyCoverIds, published?.independentCoverIds]);
}
