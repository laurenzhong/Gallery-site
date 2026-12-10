import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import type { Photo } from "../data/photos";
import { homeFormatSrcSet, imageSrcSet, publishedAssetName, sizedImageUrl } from "../lib/imageUrl";
import { DocumentPrintFormats } from "../lib/printFormats";
import { GalleryThumbnail } from "./GalleryThumbnail";

const ARROW_PATH_NEXT = "m9 18 6-6-6-6";
const ARROW_PATH_PREV = "m15 18-6-6 6-6";

const AUTOPLAY_MS = 3000;
const CAROUSEL_TRANSITION_MS = 600;
const SWIPE_THRESHOLD_PX = 48;
const IMAGE_WIDTHS = [480, 760, 1100, 1500, 2000];
const IMAGE_SIZES = "(max-width: 640px) calc(100vw - 32px), (max-width: 1440px) 76.25vw, 1098px";

function mainImageSizes(photo: Photo) {
  if (photo.width >= photo.height) return IMAGE_SIZES;
  const ratio = photo.width / photo.height;
  // Match the height cap of .landscape-main--portrait so a narrow print does not download a landscape-sized file.
  const heightLimit = `${62 * ratio}vh`;
  return `(max-width: 640px) min(calc(100vw - 32px), ${heightLimit}, ${620 * ratio}px), ` +
    `min(76.25vw, 620px, ${heightLimit}, ${700 * ratio}px)`;
}

function paintThumbnail(canvas: HTMLCanvasElement | null, thumbnail?: HTMLImageElement | null) {
  if (!canvas || !thumbnail?.complete || !thumbnail.naturalWidth) return;
  // Keep the full photographic frame of the decoded strip image. Both surfaces share one transfer.
  canvas.width = Math.min(640, Math.ceil(canvas.clientWidth * window.devicePixelRatio));
  canvas.height = Math.round(canvas.width * thumbnail.naturalHeight / thumbnail.naturalWidth);
  canvas.getContext("2d")?.drawImage(thumbnail, 0, 0, canvas.width, canvas.height);
}

type LandscapeSectionProps = {
  id: string;
  title: string;
  description?: string;
  photos: Photo[];
  onOpen: (photo: Photo, carouselPhotos: Photo[]) => void;
  className?: string;
  showTitle?: boolean;
  filterLandscape?: boolean;
  prioritizeFirst?: boolean;
  showSelectedThumbnail?: boolean;
  deferAutoplayUntilLoad?: boolean;
  galleryJpegWidths?: readonly number[];
};

export function LandscapeSection({
  id,
  title,
  description,
  photos,
  onOpen,
  className,
  showTitle = true,
  filterLandscape = true,
  prioritizeFirst = false,
  showSelectedThumbnail = false,
  deferAutoplayUntilLoad = false,
  galleryJpegWidths,
}: LandscapeSectionProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [previousIndex, setPreviousIndex] = useState<number | null>(null);
  const [transitionDirection, setTransitionDirection] = useState<"next" | "prev">("next");
  const [isPaused, setIsPaused] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const [imageStatus, setImageStatus] = useState<{ src: string; ready: boolean }>();
  const mainRef = useRef<HTMLButtonElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreNextClickRef = useRef(false);

  const landscapePhotos = useMemo(
    () => (filterLandscape ? photos.filter((photo) => photo.width > photo.height) : photos),
    [filterLandscape, photos],
  );

  const total = landscapePhotos.length;
  const hasMultiplePhotos = total > 1;
  const selectedIndex = Math.min(activeIndex, total - 1);
  const active = landscapePhotos[selectedIndex];
  const activeImageSettled = Boolean(active && imageStatus?.src === active.src);
  const activeImageReady = activeImageSettled && imageStatus?.ready === true;
  const previous =
    previousIndex !== null && previousIndex !== activeIndex
      ? landscapePhotos[previousIndex]
      : undefined;
  const showPreview = Boolean(showSelectedThumbnail && isInView && (!activeImageReady || previous));
  const formats = useContext(DocumentPrintFormats) ??
    (typeof window !== "undefined" ? window.__photographyEntry?.formats : undefined);
  const activeSrcSet = active ? homeFormatSrcSet(active.src, formats) : undefined;
  const previousSrcSet = previous ? homeFormatSrcSet(previous.src, formats) : undefined;

  useEffect(() => {
    if (showPreview) paintThumbnail(previewRef.current, trackRef.current?.children[selectedIndex]?.querySelector("img"));
  }, [selectedIndex, active?.src, showPreview]);

  useEffect(() => {
    const photo = mainRef.current;
    if (!photo) return undefined;

    const observer = new IntersectionObserver(
      ([entry]) => setIsInView(entry.intersectionRatio >= 0.25),
      { threshold: 0.25 },
    );

    observer.observe(photo);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isInView || isPaused || !hasMultiplePhotos || !activeImageSettled) return undefined;
    const advance = () => {
      if (mainRef.current?.matches(":hover, :focus-visible")) {
        setIsPaused(true);
        return;
      }
      setActiveIndex((index) => {
        const nextIndex = (index + 1) % total;
        if (nextIndex !== index) {
          setTransitionDirection("next");
          if (activeImageReady) setPreviousIndex(index);
        }
        return nextIndex;
      });
    };
    let timer: number | undefined;
    const start = () => { timer = window.setTimeout(advance, AUTOPLAY_MS); };
    // An automatic advance requests an eager image. Keep it out of the initial load.
    if (deferAutoplayUntilLoad && document.readyState !== "complete") {
      window.addEventListener("load", start, { once: true });
    } else {
      start();
    }
    return () => {
      window.removeEventListener("load", start);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeImageReady, activeImageSettled, activeIndex, deferAutoplayUntilLoad, hasMultiplePhotos, isInView, isPaused, total]);

  useEffect(() => {
    if (previousIndex === null || !activeImageReady) return undefined;
    const timer = window.setTimeout(() => setPreviousIndex(null), CAROUSEL_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [activeIndex, activeImageReady, previousIndex]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const child = track.children.item(activeIndex) as HTMLElement | undefined;
    if (!child) return;
    const container = track.parentElement;
    if (!container) return;
    const containerWidth = container.clientWidth;
    const trackWidth = track.scrollWidth;
    const maxScroll = Math.max(0, trackWidth - containerWidth);
    const desiredScroll = child.offsetLeft - (containerWidth - child.offsetWidth) / 2;
    const scroll = Math.max(0, Math.min(maxScroll, desiredScroll));
    track.style.transform = `translate3d(${-scroll}px, 0, 0)`;
  }, [activeIndex, total]);

  if (!active) return null;

  const changeActiveIndex = (getNextIndex: (index: number) => number, direction?: "next" | "prev") => {
    setActiveIndex((index) => {
      const nextIndex = getNextIndex(index);
      if (nextIndex !== index) {
        setTransitionDirection(direction ?? (nextIndex > index ? "next" : "prev"));
        if (activeImageReady) setPreviousIndex(index);
      }
      return nextIndex;
    });
  };
  const goPrev = () => changeActiveIndex((index) => (index - 1 + total) % total, "prev");
  const goNext = () => changeActiveIndex((index) => (index + 1) % total, "next");
  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "touch") {
      touchStartRef.current = { x: event.clientX, y: event.clientY };
    }
  };
  const handlePointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const touchStart = touchStartRef.current;
    touchStartRef.current = null;
    if (event.pointerType !== "touch" || !touchStart) return;

    const horizontalDistance = event.clientX - touchStart.x;
    const verticalDistance = event.clientY - touchStart.y;
    if (
      Math.abs(horizontalDistance) < SWIPE_THRESHOLD_PX ||
      Math.abs(horizontalDistance) <= Math.abs(verticalDistance)
    ) {
      return;
    }

    ignoreNextClickRef.current = true;
    if (horizontalDistance > 0) {
      goPrev();
    } else {
      goNext();
    }
  };
  const handleOpen = () => {
    if (ignoreNextClickRef.current) {
      ignoreNextClickRef.current = false;
      return;
    }
    onOpen(active, landscapePhotos);
  };
  const caption = active.title
    .replace(/^[A-Z]+_/i, "")
    .replace(/[_-]+/g, " ")
    .trim();

  return (
    <section
      className={`landscape-section${className ? ` ${className}` : ""}`}
      id={id}
      aria-label={showTitle ? undefined : `${title} gallery`}
      aria-labelledby={showTitle ? `${id}-title` : undefined}
    >
      {showTitle ? (
        <div className="featured-title-bar">
          <h2 id={`${id}-title`}>{title}</h2>
        </div>
      ) : null}
      {description ? <p className="page-module-description">{description}</p> : null}

      <div className="landscape-stage">
        {hasMultiplePhotos && (
          <button
            type="button"
            className="landscape-arrow landscape-arrow--prev"
            aria-label={`Previous ${title} photo`}
            onClick={goPrev}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="42"
              height="42"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={ARROW_PATH_PREV} />
            </svg>
          </button>
        )}

        <button
          ref={mainRef}
          type="button"
          className={`landscape-main${active.width < active.height ? " landscape-main--portrait" : ""}`}
          data-home-frame={publishedAssetName(active.src)}
          style={{ "--landscape-photo-ratio": active.width / active.height } as CSSProperties}
          onClick={handleOpen}
          onBlur={() => setIsPaused(false)}
          onFocus={() => setIsPaused(true)}
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onPointerEnter={() => setIsPaused(true)}
          onPointerLeave={() => setIsPaused(false)}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            touchStartRef.current = null;
          }}
          aria-label={`Open ${caption}`}
        >
          {previous ? (
            <img
              key={`${previousIndex}-${previous.id}`}
              className={`landscape-image landscape-image--previous${activeImageReady ? ` landscape-image--${transitionDirection}` : ""}`}
              src={sizedImageUrl(previous.src, 1800, 84)}
              srcSet={previousSrcSet ?? imageSrcSet(previous.src, IMAGE_WIDTHS, 84, galleryJpegWidths)}
              sizes={mainImageSizes(previous)}
              alt=""
              decoding="async"
            />
          ) : null}
          <GalleryThumbnail
            key={`${activeIndex}-${active.id}`}
            homepageSlot={`${id}:main`}
            className={`landscape-image landscape-image--active${previous && activeImageReady ? ` landscape-image--${transitionDirection}` : ""}`}
            src={sizedImageUrl(active.src, 1800, 84)}
            srcSet={activeSrcSet ?? imageSrcSet(active.src, IMAGE_WIDTHS, 84, galleryJpegWidths)}
            sizes={mainImageSizes(active)}
            alt={caption}
            loading={activeIndex > 0 ? "eager" : "lazy"}
            fetchPriority={prioritizeFirst ? "high" : undefined}
            decoding="async"
            data-ready={activeImageReady}
            onLoad={() => setImageStatus({ src: active.src, ready: true })}
            onError={() => setImageStatus({ src: active.src, ready: false })}
          />
          {showPreview && (
            <canvas
              ref={previewRef}
              key={`preview-${active.src}`}
              className="landscape-image landscape-image--preview"
              style={{ background: "transparent" }}
              aria-hidden="true"
            />
          )}
          {activeImageSettled && !activeImageReady && !previous && (
            <span className="landscape-image-unavailable" style={showSelectedThumbnail ? { position: "relative", zIndex: 1 } : undefined}>
              {showSelectedThumbnail ? "Full image unavailable" : "Image unavailable"}
            </span>
          )}
          <span className="landscape-caption">{caption}</span>
        </button>

        {hasMultiplePhotos && (
          <button
            type="button"
            className="landscape-arrow landscape-arrow--next"
            aria-label={`Next ${title} photo`}
            onClick={goNext}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="42"
              height="42"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d={ARROW_PATH_NEXT} />
            </svg>
          </button>
        )}
      </div>

      <div className="landscape-thumbs" role="tablist" aria-label={`${title} thumbnails`}>
        <div ref={trackRef} className="landscape-thumbs-track"
          style={{ "--selected-thumb": Math.min(activeIndex, total - 1) } as CSSProperties}>
          {landscapePhotos.map((photo, index) => (
            <button
              key={photo.id}
              type="button"
              role="tab"
              className={`landscape-thumb ${index === activeIndex ? "is-active" : ""}`}
              aria-selected={index === activeIndex}
              aria-label={`Select ${photo.title}`}
              onClick={() => changeActiveIndex(() => index)}
            >
              <GalleryThumbnail
                key={showSelectedThumbnail ? photo.src : undefined}
                homepageSlot={`${id}:thumb:${index}`}
                railThumbnail
                fetchPriority="low"
                src={sizedImageUrl(photo.src, 420, 76)}
                srcSet={imageSrcSet(photo.src, [280, 420, 560], 76)}
                sizes="140px"
                alt=""
                loading={showPreview && index === selectedIndex ? "eager" : "lazy"}
                decoding="async"
                onLoad={showPreview && index === selectedIndex ? event => paintThumbnail(previewRef.current, event.currentTarget) : undefined}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
