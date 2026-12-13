import { ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent } from "react";
import { photoRecordsById } from "../lib/routes";
import type { Photo } from "../data/photos";
import {
  photoMeta as staticPhotoMeta,
  photoStories as staticPhotoStories,
  type PhotoMeta,
  type PhotoStory,
} from "../data/stories";
import { avifPhotoSrcSet, homeFormatSrcSet, imageSrcSet, loadedLightboxImages, loadedThumbnailPrints, publishedAssetName, sizedImageUrl } from "../lib/imageUrl";
import { pilotLightboxUrl } from "../lib/lightboxPilot";
import { LightboxFilmstrip } from "./LightboxFilmstrip";
import { LivePhotoPlayer } from "./LivePhotoPlayer";

import "./lightboxTools.css";

const LightboxTools = lazy(() => import("./LightboxTools"));

type AdvancedPhotoLightboxProps = {
  photos: Photo[];
  index: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
  photoMeta?: Record<string, PhotoMeta>;
  photoStories?: Record<string, PhotoStory[]>;
  storyCoverIds?: string[];
  retryDetails?: () => void;
  prioritizeCurrentPhoto?: boolean;
  usePilotImages?: boolean;
  shareUrl?: string;
  openingPreview?: { photoId: string; src: string };
  immersive?: boolean;
  allowPicks?: boolean;
  archiveYear?: string;
};

function MetaRow({ label, value }: { label: string; value?: string | number }) {
  if (value == null || value === "") return null;

  return (
    <div className="advanced-lightbox-meta-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

type PhotoFrame = {
  width: number; height: number; pixelRatio: number; loaded: string[];
  thumbnails: ReturnType<typeof loadedThumbnailPrints>;
};

function LightboxPhoto({ photo, active, preview, frame, onReady, usePilotImages, deferNeighbors }: {
  photo: Photo; active: boolean; preview?: string; frame: PhotoFrame; onReady?: (photo: Photo) => void;
  usePilotImages: boolean;
  deferNeighbors: boolean;
}) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const isCdnImage = photo.src.includes("cdn.sanity.io");
  const formats = typeof window !== "undefined" ? window.__photographyEntry?.formats : undefined;
  const staticAvifSrcSet = isCdnImage ? homeFormatSrcSet(photo.src, formats) : undefined;
  const libraryAvifSrcSet = isCdnImage
    ? avifPhotoSrcSet(photo.src, [1200, 1400, 1600, 1920, 2200, 2340]) : undefined;
  const srcSet = staticAvifSrcSet ?? libraryAvifSrcSet ?? (isCdnImage
    ? imageSrcSet(photo.src, [480, 768, 960, 1200, 1400, 2200, 3000], width => width > 1200 ? 90 : 82)
    : undefined);
  const displayWidth = photo.width > 0 && photo.height > 0
    ? Math.min(frame.width, frame.height * photo.width / photo.height)
    : frame.width;
  const reusable = useMemo(
    () => loadedLightboxImages(photo.src, preview ? [...frame.loaded, preview] : frame.loaded, window.location.origin),
    [photo.src, preview, frame.loaded],
  );
  const [reuseFailed, setReuseFailed] = useState(false);
  const [pilotFailed, setPilotFailed] = useState(false);
  const requiredWidth = Math.ceil(displayWidth * frame.pixelRatio);
  const quality = requiredWidth > 1200 ? 90 : 82;
  const cached = reuseFailed ? undefined
    : reusable.find((image) => image.width >= requiredWidth &&
      (image.quality >= quality || (!staticAvifSrcSet && image.detailAvif)))?.src;
  const pilot = usePilotImages && !cached && !pilotFailed
    ? pilotLightboxUrl(photo.src, requiredWidth, photo.width) : undefined;
  const source = cached ?? pilot;
  const openingImage = preview ?? reusable.at(-1)?.src;

  useEffect(() => {
    if (!active || status !== "loaded" || !onReady) return;
    if (!deferNeighbors) {
      onReady(photo);
      return;
    }
    const timer = window.setTimeout(() => onReady(photo), 200);
    return () => window.clearTimeout(timer);
  }, [active, deferNeighbors, onReady, photo, status]);

  return (
    <div hidden={!active} data-ready={Boolean(openingImage) || status === "loaded"}>
      {active && openingImage && status !== "loaded" && <img src={openingImage} alt={photo.altText || photo.title} />}
      <img
        src={source ?? sizedImageUrl(photo.src, 2200, 90)}
        srcSet={source ? undefined : srcSet}
        sizes={`${displayWidth}px`}
        alt={photo.altText || `${photo.category} ${photo.title}`}
        width={photo.width}
        height={photo.height}
        decoding="async"
        fetchPriority={active ? "high" : "low"}
        hidden={status === "error" || (Boolean(openingImage) && status !== "loaded")}
        onLoad={() => setStatus("loaded")}
        onError={(event) => {
          if (pilot && event.currentTarget.currentSrc === pilot) {
            setPilotFailed(true);
            setStatus("loading");
          } else if (cached && event.currentTarget.currentSrc === cached) {
            setReuseFailed(true);
            setStatus("loading");
          } else {
            setStatus("error");
          }
        }}
      />
      {active && status === "loaded" && photo.liveVideoUrl && (
        <LivePhotoPlayer key={photo.liveVideoUrl} src={photo.liveVideoUrl} />
      )}
      {active && !openingImage && status !== "loaded" && (
        <p className={status === "loading" ? "sr-only" : "advanced-lightbox-photo-status"} role="status">
          {status === "error" ? "Photo unavailable" : "Loading photo…"}
        </p>
      )}
    </div>
  );
}

// Keep the actual figure still while it is measured for responsive images.
function expandPreview(dialog: HTMLDialogElement, figure: HTMLElement, trigger: Element | null) {
  if (!dialog.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const hash = figure.dataset.hash;
  const source = trigger?.closest("a, button")?.querySelector("img:last-of-type") ??
    (hash && document.querySelector(`[data-photo="${CSS.escape(hash)}"] img:last-of-type`));
  if (!(source instanceof HTMLImageElement) || !source.complete || !source.naturalWidth) return;
  const start = source.getBoundingClientRect();
  const end = figure.getBoundingClientRect();
  if (!start.width || !start.height || start.top >= innerHeight || start.bottom <= 0 || !end.width || !end.height) return;

  const preview = new Image();
  preview.src = source.currentSrc;
  preview.alt = "";
  Object.assign(preview.style, {
    position: "absolute", pointerEvents: "none", objectFit: "contain", zIndex: 5,
    left: end.left + "px", top: end.top + "px", width: end.width + "px", height: end.height + "px",
  });
  dialog.append(preview);
  const scale = Math.min(start.width / end.width, start.height / end.height);
  const dx = start.left - end.left + (start.width - end.width) / 2;
  const dy = start.top - end.top + (start.height - end.height) / 2;
  const motion = preview.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${scale})` },
    { transform: "none", opacity: 1, offset: .78 },
    { transform: "none", opacity: 0 },
  ], { duration: 360, easing: "cubic-bezier(.21,.76,.23,1)" });
  const remove = () => preview.remove();
  motion.onfinish = remove;
  return remove;
}

export function AdvancedPhotoLightbox({
  photos,
  index,
  onClose,
  onNavigate,
  photoMeta = photoRecordsById(photos, staticPhotoMeta),
  photoStories = photoRecordsById(photos, staticPhotoStories),
  storyCoverIds,
  shareUrl: shareUrlOverride,
  retryDetails,
  prioritizeCurrentPhoto = true,
  usePilotImages = false,
  openingPreview,
  immersive: startImmersive = false,
  allowPicks,
  archiveYear,
}: AdvancedPhotoLightboxProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied">("idle");
  const [touchStart, setTouchStart] = useState<{ x: number; y: number } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const figureRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<PhotoFrame>();
  const [readyPhoto, setReadyPhoto] = useState<Photo>();
  const photo = index >= 0 ? photos[index] : undefined;
  const isOpen = Boolean(photo);
  const [mode, setMode] = useState<boolean>();
  const immersive = mode ?? startImmersive;
  if (!isOpen && mode !== undefined) setMode(undefined);
  const details = photo ? photoMeta[photo.id] : undefined;
  const meta = photo?.capturedAt
    ? { ...details, date: photo.capturedAt.replace("T", " ").replace(/ 00:00:00$/, "") }
    : details;
  const story = photo ? photoStories[photo.id]?.[0] : undefined;
  // Fix the column choice before this photo appears, even if its story arrives later.
  const hasStory = Boolean(story || (photo && storyCoverIds?.includes(photo.id)));
  const [layout, setLayout] = useState({ id: photo?.id, index, withStory: hasStory, direction: "" });
  if (layout.id !== photo?.id) {
    const direction = !layout.id || !photo ? "" : index > layout.index ? "next" : "prev";
    setLayout({ id: photo?.id, index, withStory: hasStory, direction });
  }
  const canGoPrev = index > 0;
  const canGoNext = index < photos.length - 1;

  const shareUrl = shareUrlOverride ?? (typeof window === "undefined" ? "" : window.location.href);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const figure = figureRef.current;
    if (!isOpen || !dialog || !figure) return;

    const trigger = document.activeElement;
    dialog.showModal();
    document.body.classList.add("advanced-lightbox-is-open");

    const loaded = Array.from(document.images)
      .filter((image) => image.complete && image.naturalWidth > 0)
      .map((image) => image.currentSrc);
    const thumbnails = loadedThumbnailPrints(loaded);
    let resolution: MediaQueryList;
    const measure = () => {
      const pixelRatio = window.devicePixelRatio;
      if (!resolution?.matches) {
        resolution?.removeEventListener("change", measure);
        resolution = window.matchMedia(`(resolution: ${pixelRatio}dppx)`);
        resolution.addEventListener("change", measure);
      }
      const { width, height } = figure.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setFrame((current) => {
          if (current?.width === width && current.height === height && current.pixelRatio === pixelRatio) return current;
          return { width, height, pixelRatio, loaded, thumbnails };
        });
      }
    };
    measure();
    const clearPreview = expandPreview(dialog, figure, trigger);
    const observer = new ResizeObserver(measure);
    observer.observe(figure);
    window.addEventListener("resize", measure);

    return () => {
      clearPreview?.();
      observer.disconnect();
      resolution.removeEventListener("change", measure);
      window.removeEventListener("resize", measure);
      setFrame(undefined);
      setReadyPhoto(undefined);
      document.body.classList.remove("advanced-lightbox-is-open");
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    setCopyState("idle");
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [photo?.id]);

  if (!photo) return null;

  // Keep already-admitted neighbors mounted on navigation. Start new preloads
  // once the selected image has loaded.
  const readyIndex = readyPhoto ? photos.indexOf(readyPhoto) : -1;
  // Allow a brief close gesture only on entry, and only when every neighbor
  // already has a decoded preview wide enough for the whole frame.
  const deferNeighbors = !readyPhoto && !!frame && [photos[index - 1], photos[index + 1]].every(neighbor => {
    if (!neighbor) return true;
    const asset = publishedAssetName(neighbor.src);
    return asset && (frame.thumbnails.get(asset)?.width ?? 0) >= frame.width * frame.pixelRatio;
  });
  const nearbyIndexes = [index, index + 1, index - 1].filter((candidate) =>
    !prioritizeCurrentPhoto || candidate === index || (readyIndex >= 0 && Math.abs(candidate - readyIndex) <= 1));

  const copyLink = async () => {
    if (!navigator.clipboard || !shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopyState("copied");
  };

  const navigateByOffset = (offset: number) => {
    const nextIndex = index + offset;
    if (nextIndex < 0 || nextIndex >= photos.length) return;
    onNavigate(nextIndex);
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDialogElement>) => {
    if (!touchStart || event.changedTouches.length === 0) return;

    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - touchStart.x;
    const deltaY = touch.clientY - touchStart.y;

    setTouchStart(null);

    if (Math.abs(deltaX) < 72 || Math.abs(deltaX) < Math.abs(deltaY) * 1.35) return;
    navigateByOffset(deltaX > 0 ? -1 : 1);
  };

  const storyPanel = story ? (
    <article key={photo.id} className="advanced-lightbox-story" aria-labelledby="advanced-lightbox-story-title">
      <div className="advanced-lightbox-section-head">
        <p>Journal Note</p>
        <h2 id="advanced-lightbox-story-title">{story.title}</h2>
      </div>

      {story.excerpt ? <p className="advanced-lightbox-story-excerpt">{story.excerpt}</p> : null}

      <div className="advanced-lightbox-story-body">
        {story.body.map((paragraph, paragraphIndex) => (
          <p key={paragraphIndex}>{paragraph}</p>
        ))}
      </div>
    </article>
  ) : null;

  return (
    <dialog
      ref={dialogRef}
      className="advanced-lightbox"
      data-immersive={immersive || undefined}
      role="dialog"
      aria-label={`${photo.title} details`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.target instanceof HTMLSelectElement) return;
        if (event.key === "ArrowLeft") navigateByOffset(-1);
        if (event.key === "ArrowRight") navigateByOffset(1);
      }}
      onTouchStart={(event) => {
        if (event.touches.length !== 1 || (event.target instanceof Element && event.target.closest(".advanced-lightbox-filmstrip"))) {
          setTouchStart(null);
          return;
        }
        setTouchStart({ x: event.touches[0].clientX, y: event.touches[0].clientY });
      }}
      onTouchCancel={() => setTouchStart(null)}
      onTouchEnd={handleTouchEnd}
    >
      <div className="advanced-lightbox-frame">
        <button type="button" className="advanced-lightbox-close" onClick={onClose} aria-label="Close photo details">
          <X size={30} strokeWidth={1.8} />
        </button>

        <Suspense fallback={null}>
          <LightboxTools photo={photo} meta={meta} index={index} total={photos.length}
            dialog={dialogRef} immersive={immersive} setImmersive={setMode}
            allowPicks={allowPicks} year={archiveYear} onNavigate={onNavigate} />
        </Suspense>

        <button
          type="button"
          className="advanced-lightbox-nav advanced-lightbox-nav--prev"
          onClick={() => navigateByOffset(-1)}
          aria-label="Previous photo"
          aria-disabled={!canGoPrev}
        >
          <ChevronLeft size={36} strokeWidth={1.7} />
        </button>
        <button
          type="button"
          className="advanced-lightbox-nav advanced-lightbox-nav--next"
          onClick={() => navigateByOffset(1)}
          aria-label="Next photo"
          aria-disabled={!canGoNext}
        >
          <ChevronRight size={36} strokeWidth={1.7} />
        </button>

        <div className={layout.withStory ? "advanced-lightbox-layout advanced-lightbox-layout--story" : "advanced-lightbox-layout"}>
          <div className="advanced-lightbox-main" ref={mainRef}>
            <figure className="advanced-lightbox-photo" ref={figureRef} data-direction={layout.direction}
              data-hash={photo.hash}
              style={{ aspectRatio: photo.width && photo.height ? `${photo.width} / ${photo.height}` : "3 / 2" }}>
              {frame && nearbyIndexes.map((photoIndex) => {
                const candidate = photos[photoIndex];
                const active = photoIndex === index;
                if (!candidate || (!active && !candidate.src.includes("cdn.sanity.io"))) return null;
                return (
                  <LightboxPhoto key={`${photoIndex}:${candidate.id}:${candidate.src}`} photo={candidate} active={active}
                    frame={frame} usePilotImages={usePilotImages} deferNeighbors={deferNeighbors}
                    onReady={prioritizeCurrentPhoto ? setReadyPhoto : undefined}
                    preview={openingPreview?.photoId === candidate.id ? openingPreview.src : undefined} />
                );
              })}
            </figure>

            <section className="advanced-lightbox-meta" aria-labelledby="advanced-lightbox-meta-title">
              <div className="advanced-lightbox-section-head">
                <p>{photo.category}</p>
                <h2 id="advanced-lightbox-meta-title">{photo.title}</h2>
              </div>
              {retryDetails && <button type="button" onClick={retryDetails}>Retry photo details</button>}
              <dl className="advanced-lightbox-meta-list">
                <MetaRow label="File" value={photo.filename} />
                <MetaRow label="Date" value={meta?.date} />
                <MetaRow label="Location" value={meta?.location} />
                <MetaRow label="Camera" value={meta?.camera} />
                <MetaRow label="Lens" value={meta?.lens} />
                <MetaRow label="Aperture" value={meta?.aperture} />
                <MetaRow label="Shutter" value={meta?.shutter} />
                <MetaRow label="ISO" value={meta?.iso} />
                <MetaRow label="Focal" value={meta?.focalLength} />
              </dl>
              <button type="button" className="advanced-lightbox-copy" onClick={copyLink}>
                <Copy size={16} strokeWidth={1.8} />
                <span>{copyState === "copied" ? "Copied" : "Copy link"}</span>
              </button>
            </section>

            {!immersive && <LightboxFilmstrip photos={photos} index={index} onNavigate={onNavigate} thumbnails={frame?.thumbnails} />}

            {!layout.withStory && storyPanel}
          </div>
          {layout.withStory && storyPanel}
        </div>
      </div>
    </dialog>
  );
}
