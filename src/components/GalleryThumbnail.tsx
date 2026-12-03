import { createContext, useContext, useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

import { watchVisiblePhoto } from "../lib/visiblePhotos";

const scheduledContext = createContext(false);
export const ScheduleVisiblePhotos = scheduledContext.Provider;

const pauseContext = createContext<boolean | undefined>(undefined);
export const GalleryThumbnailsPaused = pauseContext.Provider;

const lookAheadContext = createContext(false);
export const GalleryThumbnailLookAhead = lookAheadContext.Provider;

const pending = new Map<Element, () => void>();
const observers = new Map<boolean, IntersectionObserver>();

function watchThumbnail(image: HTMLImageElement, reveal: () => void, lookAhead: boolean) {
  const observer = observers.get(lookAhead) ?? new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) pending.get(entry.target)?.();
    }
  }, { rootMargin: lookAhead ? "1500px 320px" : "320px 0px" });
  observers.set(lookAhead, observer);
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

export function GalleryThumbnail({ src, srcSet, loading, style, railThumbnail = false, mediaSource, ...props }: ImgHTMLAttributes<HTMLImageElement> & {
  railThumbnail?: boolean;
  mediaSource?: { media: string; src: string };
}) {
  const paused = useContext(pauseContext);
  const lookAhead = useContext(lookAheadContext);
  const scheduled = useContext(scheduledContext);
  const ref = useRef<HTMLImageElement>(null);
  const [started, setStarted] = useState(!scheduled && !paused && loading === "eager");

  useEffect(() => {
    if (scheduled || started || paused !== false || !ref.current) return;
    if (loading === "eager" || typeof IntersectionObserver === "undefined") {
      setStarted(true);
      return;
    }
    return watchThumbnail(ref.current, () => setStarted(true), lookAhead);
  }, [loading, paused, started, lookAhead, scheduled]);

  useEffect(() => {
    if (!scheduled || paused || !ref.current || ref.current.complete && ref.current.naturalWidth) return;
    if (typeof IntersectionObserver === "undefined") { setStarted(true); return; }
    return watchVisiblePhoto(ref.current, setStarted, railThumbnail);
  }, [scheduled, paused, src, srcSet, railThumbnail]);

  // Once admitted, keep the original img mounted through opening and closing the dialog.
  const load = paused === undefined || started;
  // Balcony already gates requests by distance. Fetch as soon as its observer admits a photo.
  const image = <img {...props} ref={ref} src={load ? src : undefined} srcSet={load ? srcSet : undefined}
    loading={(scheduled || lookAhead) && started ? "eager" : loading} style={load ? style : { ...style, visibility: "hidden" }} />;
  if (!mediaSource) return image;
  return (
    <picture style={{ display: "contents" }} onErrorCapture={event => {
      if (ref.current?.currentSrc === new URL(mediaSource.src, document.baseURI).href) {
        event.currentTarget.querySelector("source")?.removeAttribute("srcset");
      }
    }}>
      <source media={mediaSource.media} srcSet={load ? mediaSource.src : undefined} />
      {image}
    </picture>
  );
}
