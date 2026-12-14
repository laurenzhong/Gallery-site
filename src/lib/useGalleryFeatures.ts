import { createContext, useEffect, useMemo, useState } from "react";
import { featureDraftNavigate, featureDraftContent, featureDraftParam, featureDraftReady, galleryFeatureQuery, type GalleryFeatureKey } from "./galleryFeatureQuery";
import { resolveGalleryFeatures, type GalleryFeatureDocuments } from "./galleryFeatures";
import { isPagePreviewOrigin } from "./pageDraftPreview";
import { fetchCms, isSanityConfigured } from "./sanity";
import type { StudioPreview } from "./studioPreview";

declare const __GALLERY_FEATURES__: GalleryFeatureDocuments;
const initial = resolveGalleryFeatures(typeof __GALLERY_FEATURES__ === "undefined" ? {} : __GALLERY_FEATURES__);

export { initial as initialGalleryFeatures };

// The static homepage renderer and all three React homepage layouts share this fallback.
export const AtlasContext = createContext(initial.atlasSettings);
export const ExhibitionContext = createContext(initial.exhibitionProgram);

const pages: Record<string, GalleryFeatureKey[]> = {
  "/": ["exhibitionProgram"],
  "/photography": ["exhibitionProgram"],
  "/exhibitions": ["exhibitionProgram"],
  "/exhibition": ["exhibitionProgram"],
  "/map": ["atlasSettings"],
  "/field-notes": ["atlasSettings"],
  "/archive": ["archiveSettings", "lightClockSettings"],
  "/yearbook": ["yearbookSettings"],
  "/light-clock": ["lightClockSettings"],
};

export function useGalleryFeatures(pathname: string, studio?: StudioPreview) {
  const keys = pages[pathname];
  const [published, setPublished] = useState<GalleryFeatureDocuments>();
  const [preview, setPreview] = useState<GalleryFeatureDocuments>();
  const [requested] = useState(() => new URLSearchParams(location.search).get(featureDraftParam));
  const editing = keys?.find(key => key === requested);
  const presentation = !!studio;

  useEffect(() => {
    if (!keys || presentation || !isSanityConfigured()) return;
    let active = true;
    fetchCms<GalleryFeatureDocuments>(galleryFeatureQuery(keys)).then(documents => {
      if (active && documents) setPublished(documents);
    }).catch(() => {
      // Keep the rendered programme if the refresh fails. Unverified walks
      // stay closed until their publication status can be read.
      if (active) setPublished({});
    });
    return () => { active = false; };
  }, [keys, presentation]);

  useEffect(() => {
    if (!editing || window.parent === window || !document.referrer) return;
    const source = new URL(document.referrer);
    if (!isPagePreviewOrigin(source, new URL(location.href))) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== source.origin ||
          event.data?.type !== featureDraftContent || event.data.feature !== editing) return;
      const draft = event.data.document;
      if (draft === null) setPreview(undefined);
      else if (draft && typeof draft === "object") setPreview({ [editing]: draft });
    };
    // Keep the Studio as the iframe's referrer when a visitor follows links
    // within the edited feature, including previews on separate local ports.
    const navigate = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.target || link.download) return;
      const target = new URL(link.href);
      if (target.origin !== location.origin || !pages[target.pathname]?.includes(editing)) return;
      event.preventDefault();
      window.parent.postMessage({
        type: featureDraftNavigate, feature: editing, path: target.pathname + target.search + target.hash,
      }, source.origin);
    };
    document.addEventListener("click", navigate);
    window.addEventListener("message", receive);
    window.parent.postMessage({ type: featureDraftReady, feature: editing }, source.origin);
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("click", navigate);
    };
  }, [editing]);

  const live = studio?.documents?.galleryFeatures ?? published;
  return useMemo(() => {
    const base = live ? resolveGalleryFeatures(live, initial) : initial;
    const features = editing && preview ? resolveGalleryFeatures(preview, base) : base;
    // A hidden walk must not flash into view before the route permission arrives.
    const awaitingRoute = keys?.includes("atlasSettings") && isSanityConfigured() && !preview?.atlasSettings &&
      (!live?.atlasSettings || (!presentation && !live.atlasSettings.trail));
    return {
      ...features,
      atlasPending: awaitingRoute && !live && !studio?.error,
      atlasSettings: awaitingRoute ? { ...features.atlasSettings, trailAvailable: false } : features.atlasSettings,
    };
  }, [live, editing, preview, keys, presentation, studio?.error]);
}
