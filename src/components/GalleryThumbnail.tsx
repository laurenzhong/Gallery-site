import { createContext, useContext, useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

const pauseContext = createContext<boolean | undefined>(undefined);
export const GalleryThumbnailsPaused = pauseContext.Provider;

const pending = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

function watchThumbnail(image: HTMLImageElement, reveal: () => void) {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) pending.get(entry.target)?.();
    }
  }, { rootMargin: "320px 0px" });
  pending.set(image, reveal);
  observer.observe(image);
  return () => {
    observer?.unobserve(image);
    pending.delete(image);
    if (!pending.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

export function GalleryThumbnail({ src, srcSet, loading, style, ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  const paused = useContext(pauseContext);
  const ref = useRef<HTMLImageElement>(null);
  const [started, setStarted] = useState(!paused && loading === "eager");

  useEffect(() => {
    if (started || paused !== false || !ref.current) return;
    if (loading === "eager" || typeof IntersectionObserver === "undefined") {
      setStarted(true);
      return;
    }
    return watchThumbnail(ref.current, () => setStarted(true));
  }, [loading, paused, started]);

  // Once admitted, keep the original img mounted through opening and closing the dialog.
  const load = paused === undefined || started;
  return <img {...props} ref={ref} src={load ? src : undefined} srcSet={load ? srcSet : undefined}
    loading={loading} style={load ? style : { ...style, visibility: "hidden" }} />;
}
