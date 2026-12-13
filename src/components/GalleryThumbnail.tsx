import { createContext, useContext, useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

import { watchVisiblePhoto } from "../lib/visiblePhotos";
import { watchHomepagePhoto } from "../lib/homepagePhotos";
import { GalleryThumbnailsPaused, HomepagePhotoLoading } from "../lib/galleryLoading";

export { GalleryThumbnailsPaused, HomepagePhotoLoading };

const scheduledContext = createContext(false);
export const ScheduleVisiblePhotos = scheduledContext.Provider;

const lookAheadContext = createContext(false);
export const GalleryThumbnailLookAhead = lookAheadContext.Provider;

const pending = new Map<Element, () => void>();
const observers = new Map<string, IntersectionObserver>();

function watchThumbnail(image: HTMLImageElement, reveal: () => void, lookAhead: boolean) {
  // Two rows of full-width grid photos are enough to get a head start
  // on scrolling without competing with the visible mobile photographs.
  const mobileGrid = lookAhead && image.closest(".balcony-grid") && window.matchMedia("(max-width: 640px)").matches;
  const rootMargin = mobileGrid ? "640px 0px" : lookAhead ? "1500px 320px" : "320px 0px";
  const observer = observers.get(rootMargin) ?? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) pending.get(entry.target)?.();
    }
  }, { rootMargin });
  observers.set(rootMargin, observer);
  pending.set(image, reveal);
  observer.observe(image);
  return () => {
    observer?.unobserve(image);
    pending.delete(image);
    if (!pending.size) {
      for (const active of observers.values()) active.disconnect();
      observers.clear();
    }
  };
}

export function GalleryThumbnail({ src, srcSet, loading, style, homepageSlot, homepageAvif, railThumbnail = false, ...props }: ImgHTMLAttributes<HTMLImageElement> & {
  homepageSlot?: string;
  homepageAvif?: string;
  railThumbnail?: boolean;
}) {
  const homepage = useContext(HomepagePhotoLoading);
  const paused = useContext(GalleryThumbnailsPaused);
  const lookAhead = useContext(lookAheadContext);
  const scheduled = useContext(scheduledContext);
  const ref = useRef<HTMLImageElement>(null);
  const active = homepage === "interactive" && homepageSlot ? window.__homepageStartedPhotos?.get(homepageSlot) : undefined;
  const resumed = active && active.src === src && active.srcSet === srcSet && active.sizes === props.sizes;
  const [started, setStarted] = useState(homepage ? !!resumed : !scheduled && !paused && loading === "eager");

  useEffect(() => {
    const image = ref.current;
    if (homepage !== "interactive" || paused || !image || !src || (image.complete && image.naturalWidth)) return;
    return watchHomepagePhoto(image, railThumbnail, () => setStarted(true));
  }, [homepage, paused, railThumbnail, src, srcSet]);

  useEffect(() => {
    if (homepage || scheduled || started || paused !== false || !ref.current) return;
    if (loading === "eager" || typeof IntersectionObserver === "undefined") {
      setStarted(true);
      return;
    }
    return watchThumbnail(ref.current, () => setStarted(true), lookAhead);
  }, [homepage, loading, paused, started, lookAhead, scheduled]);

  useEffect(() => {
    if (homepage || !scheduled || paused || !ref.current || ref.current.complete && ref.current.naturalWidth) return;
    if ((railThumbnail && loading === "eager") || typeof IntersectionObserver === "undefined") { setStarted(true); return; }
    return watchVisiblePhoto(ref.current, setStarted, railThumbnail);
  }, [homepage, scheduled, paused, src, srcSet, railThumbnail, loading]);

  if (homepage) {
    const image = <img {...props} ref={ref} style={style} src={started ? src : undefined} srcSet={started ? srcSet : undefined}
      loading={started ? "eager" : "lazy"} fetchPriority={railThumbnail ? "low" : undefined}
      data-home-slot={homepage === "document" ? homepageSlot : undefined}
      data-home-src={homepage === "document" ? src : undefined}
      data-home-srcset={homepage === "document" ? srcSet : undefined}
      data-home-rail={homepage === "document" && railThumbnail ? "" : undefined} />;
    if (!homepageAvif) return image;
    return (
      <picture>
        <source type="image/avif" sizes={props.sizes} data-print-avif=""
          data-home-avif={homepage === "document" ? homepageAvif : undefined}
          srcSet={started && !(resumed && active.avifFailed) ? homepageAvif : undefined} />
        {image}
      </picture>
    );
  }

  // Once admitted, keep the original img mounted through opening and closing the dialog.
  const load = paused === undefined || started;
  // Balcony already gates requests by distance. Fetch as soon as its observer admits a photo.
  return <img {...props} ref={ref} src={load ? src : undefined} srcSet={load ? srcSet : undefined}
    loading={(scheduled || lookAhead) && started ? "eager" : loading} style={load ? style : { ...style, visibility: "hidden" }} />;
}
