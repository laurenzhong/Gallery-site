import { createContext, useContext, type ImgHTMLAttributes, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Photo } from "../data/photos";
import type { PhotoMeta, PhotoStory } from "../data/stories";
import { balconyHeroImage, type BalconyChapterImage, type CoverMirror, galleryOriginalSource, imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { chaptersFromLegacyBalcony, type BalconyGallery, type PhotobalconyLayout, type PhotobalconyPeriod } from "../lib/photobalconyLayout";
import { photoPath } from "../lib/routes";
import { GalleryThumbnail, GalleryThumbnailLookAhead, GalleryThumbnailsPaused } from "./GalleryThumbnail";
import { AdvancedPhotoLightbox } from "./AdvancedPhotoLightbox";

type BalconyViewProps = {
  storyCoverIds?: string[];
  coverMirror?: CoverMirror;
  firstFrame?: { src: string; image: string };
  galleryMirrors?: BalconyChapterImage[];
  serverDocument?: boolean;
  photos: Photo[];
  layout?: PhotobalconyLayout;
  photoMeta?: Record<string, PhotoMeta>;
  photoStories?: Record<string, PhotoStory[]>;
};

export const DEFAULT_BALCONY_TITLE = "Balcony View";

type BalconyCarouselProps = {
  title: string;
  photos: Photo[];
  onOpen: (photo: Photo, trigger: HTMLButtonElement) => void;
};

type PhotoButtonProps = {
  photo: Photo;
  className: string;
  homepageSlot?: string;
  sizes?: string;
  src?: string;
  srcSet?: string;
  loading?: "eager" | "lazy";
  onOpen: (photo: Photo, trigger: HTMLButtonElement) => void;
};

const CAROUSEL_TRANSITION_MS = 600;
const SWIPE_THRESHOLD_PX = 48;
const DEFAULT_BALCONY_TITLES = {
  may: "2026",
  march: "Jul 2026",
  february: "May - Jun 2026",
  january: "Apr 2026",
  winter: "Mar 2026",
  summer: "Jan - Feb 2026",
};

const byFilenames = (photos: Photo[], filenames: string[]) =>
  filenames.flatMap((filename) => {
    const photo = photos.find((item) => item.filename === filename);
    return photo ? [photo] : [];
  });

const configuredPhotos = (layout: PhotobalconyLayout | undefined, configured: Photo[] | undefined, fallback: Photo[]) =>
  layout ? (configured ?? []) : fallback;

const galleryImages = createContext<ReadonlyMap<string, BalconyChapterImage> | undefined>(undefined);

function useBalconyImage(photo: Photo) {
  return useContext(galleryImages)?.get(galleryOriginalSource(photo.src));
}

function placeholderStyle(image?: BalconyChapterImage) {
  return image?.placeholder ? { backgroundImage: `url("${image.placeholder}")` } : undefined;
}

function BalconyPreview({ photo, image }: { photo: Photo; image?: BalconyChapterImage }) {
  const src = image?.firstFrameUrl;
  if (!src) return null;
  return <img className="balcony-chapter-preview" src={src} alt="" aria-hidden="true"
    width={photo.width} height={photo.height} loading="lazy" decoding="async" fetchPriority="low" />;
}

function BalconyThumbnail({ photo, src, srcSet, ...props }: ImgHTMLAttributes<HTMLImageElement> & {
  photo: Photo;
  homepageSlot?: string;
}) {
  const mirror = useBalconyImage(photo);
  const [failed, setFailed] = useState(false);
  const local = !failed && mirror;
  return <GalleryThumbnail {...props} src={local ? local.fallback : src} srcSet={local ? local.srcset : srcSet}
    onError={local ? () => setFailed(true) : undefined} />;
}

function PhotoButton({
  photo,
  className,
  homepageSlot,
  sizes = "(max-width: 700px) 92vw, 32vw",
  src = sizedImageUrl(photo.src, 900),
  srcSet = imageSrcSet(photo.src, [700, 1100]),
  loading = "lazy",
  onOpen,
}: PhotoButtonProps) {
  const image = useBalconyImage(photo);
  return (
    <button type="button" className={className} data-balcony-photo={galleryOriginalSource(photo.src)}
      style={placeholderStyle(image)} onClick={(event) => onOpen(photo, event.currentTarget)} aria-label={`Open ${photo.title}`}>
      <BalconyPreview photo={photo} image={image} />
      <BalconyThumbnail
        photo={photo}
        homepageSlot={homepageSlot}
        src={src}
        srcSet={srcSet}
        sizes={sizes}
        alt={`${photo.category} ${photo.title}`}
        width={photo.width}
        height={photo.height}
        loading={loading}
        decoding="async"
      />
    </button>
  );
}

function BalconyHero({ photo, mirror, firstFrame }: { photo: Photo; mirror?: CoverMirror; firstFrame?: string }) {
  const [mirrorFailed, setMirrorFailed] = useState(false);
  const source = galleryOriginalSource(photo.src);
  const useMirror = !mirrorFailed && mirror && galleryOriginalSource(mirror.src) === source;
  return (
    <div className="balcony-hero" data-balcony-photo={source}>
      <picture>
        {firstFrame && <source type="image/avif" srcSet={firstFrame} />}
        <img className="balcony-first-frame" src={sizedImageUrl(photo.src, 768, 52)}
          alt="" width={photo.width} height={photo.height} />
      </picture>
      <picture>
        {useMirror && <source type={mirror.type} srcSet={mirror.srcset} sizes={balconyHeroImage.sizes} />}
        <img className="balcony-hero-detail"
          src={sizedImageUrl(photo.src, balconyHeroImage.fallbackWidth, balconyHeroImage.quality)}
          srcSet={imageSrcSet(photo.src, balconyHeroImage.widths, balconyHeroImage.quality)}
          sizes={balconyHeroImage.sizes} alt={photo.altText || photo.title}
          width={photo.width} height={photo.height} loading="eager" fetchPriority="high"
          onError={useMirror ? () => setMirrorFailed(true) : undefined} />
      </picture>
    </div>
  );
}

function BalconyCarousel({ title, photos, onOpen }: BalconyCarouselProps) {
  const [activeId, setActiveId] = useState(photos[0]?.id);
  const [transition, setTransition] = useState<{ previous: Photo; direction: "next" | "prev" }>();
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreNextClickRef = useRef(false);
  const activeIndex = Math.max(0, photos.findIndex((photo) => photo.id === activeId));
  const active = photos[activeIndex];
  const image = useBalconyImage(active);

  useEffect(() => {
    if (!transition) return;
    const timer = window.setTimeout(() => setTransition(undefined), CAROUSEL_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [transition]);

  const changeSlide = (direction: "next" | "prev") => {
    const offset = direction === "next" ? 1 : -1;
    setTransition({ previous: active, direction });
    setActiveId(photos[(activeIndex + offset + photos.length) % photos.length].id);
  };
  const goPrev = () => changeSlide("prev");
  const goNext = () => changeSlide("next");
  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    ignoreNextClickRef.current = false;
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
  const handleOpen = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (event.detail && ignoreNextClickRef.current) {
      ignoreNextClickRef.current = false;
      return;
    }
    onOpen(active, event.currentTarget);
  };

  return (
    <section className="balcony-carousel" aria-label={`${title} slideshow`}>
      <button
        type="button"
        className="balcony-carousel-arrow balcony-carousel-arrow--prev"
        aria-label={`Previous ${title} photo`}
        onClick={goPrev}
      >
        <ChevronLeft size={42} strokeWidth={1.3} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="balcony-carousel-main"
        data-balcony-photo={galleryOriginalSource(active.src)}
        style={placeholderStyle(image)}
        onClick={handleOpen}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          touchStartRef.current = null;
        }}
        aria-label={`Open ${active.title}`}
      >
        <BalconyPreview photo={active} image={image} />
        {transition ? (
          <BalconyThumbnail photo={transition.previous} loading="eager"
            key={`previous-${transition.previous.id}`}
            className={`balcony-carousel-image balcony-carousel-image--previous balcony-carousel-image--${transition.direction}`}
            src={sizedImageUrl(transition.previous.src, 1500, 82)}
            srcSet={imageSrcSet(transition.previous.src, [480, 800, 1100, 1440, 1700], 82)}
            sizes="(max-width: 900px) 100vw, 92vw"
            alt=""
            decoding="async"
          />
        ) : null}
        <BalconyThumbnail photo={active}
          key={`active-${active.id}`}
          className={`balcony-carousel-image${transition ? ` balcony-carousel-image--active balcony-carousel-image--${transition.direction}` : ""}`}
          src={sizedImageUrl(active.src, 1500, 82)}
          srcSet={imageSrcSet(active.src, [480, 800, 1100, 1440, 1700], 82)}
          sizes="(max-width: 900px) 100vw, 92vw"
          alt={`${active.category} ${active.title}`}
          width={active.width}
          height={active.height}
          loading={transition ? "eager" : "lazy"}
          decoding="async"
        />
      </button>

      <button
        type="button"
        className="balcony-carousel-arrow balcony-carousel-arrow--next"
        aria-label={`Next ${title} photo`}
        onClick={goNext}
      >
        <ChevronRight size={42} strokeWidth={1.3} aria-hidden="true" />
      </button>
      <span className="balcony-carousel-count" aria-live="polite" aria-atomic="true">
        <span className="sr-only">Photo </span>{activeIndex + 1} / {photos.length}
      </span>
    </section>
  );
}

export function BalconyView({ photos, layout, photoMeta, photoStories, storyCoverIds, coverMirror, firstFrame, galleryMirrors, serverDocument }: BalconyViewProps) {
  const [lightboxState, setLightboxState] = useState<{ photos: Photo[]; index: number } | null>(null);
  const mirrors = useMemo(() => new Map(galleryMirrors?.map(photo => [galleryOriginalSource(photo.src), photo])), [galleryMirrors]);
  const pageRef = useRef<HTMLElement>(null);
  const openingPreview = useRef<{ photoId: string; src: string } | undefined>(undefined);

  const content = useMemo(() => {
    const fallbackHero =
      photos.find((photo) => photo.filename === "DSC_0243.JPG") ??
      photos.find((photo) => photo.category === "石塘度假区") ??
      photos[0];

    const fallbackMay = byFilenames(photos, ["DSC_0257.JPG", "DSC_0518.JPG", "DSC_0521.JPG", "DSC_0522.JPG"]);
    const fallbackMarchPortraits = byFilenames(photos, ["DSC_0264.JPG", "DSC_0335.JPG", "DSC_0396.JPG", "DSC_0470.JPG"]);
    const fallbackMarchWide = byFilenames(photos, ["DSC_0534.JPG", "DSC_0555.JPG", "DSC_0566.JPG"]);
    const fallbackFebruary = byFilenames(photos, ["DSC_0580.JPG", "DSC_0613.JPG", "DSC_0626.JPG", "DSC_0632.JPG"]);
    const fallbackJanuary = byFilenames(photos, ["DSC_0513.JPG", "DSC_0514.JPG", "DSC_0520.JPG", "DSC_0538.JPG"]);
    const fallbackWinter = byFilenames(photos, ["DSC_0546.JPG", "DSC_0551.JPG", "DSC_0552.JPG", "DSC_0571.JPG"]);
    const fallbackSummer = byFilenames(photos, ["DSC_0638.JPG", "DSC_0648.JPG", "DSC_0917.JPG", "DSC_2196.JPG"]);

    const may = configuredPhotos(layout, layout?.mayPhotos, fallbackMay);
    const marchPortraits = configuredPhotos(layout, layout?.marchPortraitPhotos, fallbackMarchPortraits);
    const marchWide = configuredPhotos(layout, layout?.marchWidePhotos, fallbackMarchWide);
    const february = configuredPhotos(layout, layout?.februaryPhotos, fallbackFebruary);
    const january = configuredPhotos(layout, layout?.januaryPhotos, fallbackJanuary);
    const winter = configuredPhotos(layout, layout?.winterPhotos, fallbackWinter);
    const summer = configuredPhotos(layout, layout?.summerPhotos, fallbackSummer);

    const fallbackPeriods: PhotobalconyPeriod[] = [
      { key: "may", title: layout?.mayTitle || DEFAULT_BALCONY_TITLES.may, photos: may },
      { key: "marchPortraits", title: layout?.marchTitle || DEFAULT_BALCONY_TITLES.march, photos: marchPortraits },
      { key: "marchWide", title: layout?.marchTitle || DEFAULT_BALCONY_TITLES.march, photos: marchWide },
      { key: "february", title: layout?.februaryTitle || DEFAULT_BALCONY_TITLES.february, photos: february },
      { key: "january", title: layout?.januaryTitle || DEFAULT_BALCONY_TITLES.january, photos: january },
      { key: "winter", title: layout?.winterTitle || DEFAULT_BALCONY_TITLES.winter, photos: winter },
      { key: "summer", title: layout?.summerTitle || DEFAULT_BALCONY_TITLES.summer, photos: summer },
    ];

    return {
      hero: layout?.heroPhoto ?? fallbackHero,
      chapters: layout?.chapters ?? chaptersFromLegacyBalcony(fallbackPeriods.filter((period) => period.photos.length)),
    };
  }, [layout, photos]);

  useLayoutEffect(() => {
    if (!window.IntersectionObserver || !pageRef.current) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute("data-reveal", "shown");
        observer.unobserve(entry.target);
      }
    });
    for (const heading of pageRef.current.querySelectorAll(".balcony-month-title h2:not([data-reveal=shown])")) {
      heading.setAttribute("data-reveal", "pending");
      observer.observe(heading);
    }
    return () => observer.disconnect();
  }, [content.chapters]);

  const openPhoto = (photo: Photo, lightboxPhotos: Photo[], trigger: HTMLButtonElement) => {
    const index = lightboxPhotos.findIndex((item) => item.id === photo.id);
    if (index >= 0) {
      trigger.focus({ preventScroll: true });
      const thumbnail = trigger.querySelector<HTMLImageElement>("img:last-of-type");
      openingPreview.current = thumbnail?.complete && thumbnail.naturalWidth ? { photoId: photo.id, src: thumbnail.currentSrc } : undefined;
      setLightboxState({ photos: lightboxPhotos, index });
    }
  };

  return (
    <article ref={pageRef} className="balcony-page" aria-labelledby="balcony-title">
      {content.hero && <BalconyHero key={galleryOriginalSource(content.hero.src)} photo={content.hero} mirror={coverMirror}
        firstFrame={firstFrame && galleryOriginalSource(firstFrame.src) === galleryOriginalSource(content.hero.src) ? firstFrame.image : undefined} />}

      <header className="balcony-intro">
        <h1 id="balcony-title">{layout?.title?.trim() || DEFAULT_BALCONY_TITLE}</h1>
        {layout?.subtitle?.trim() ? <p>{layout.subtitle}</p> : null}
      </header>

      <galleryImages.Provider value={mirrors}>
        <GalleryThumbnailsPaused value={serverDocument ? undefined : Boolean(lightboxState)}>
          <GalleryThumbnailLookAhead value={true}>
            {content.chapters.map((chapter) => (
              <section className="balcony-chapter" key={chapter.id} aria-labelledby={`balcony-${chapter.id}`}>
                <header className="balcony-month-title">
                  <h2 id={`balcony-${chapter.id}`}>{chapter.title}</h2>
                </header>
                {chapter.galleries.map((gallery) => (
                  <div className="balcony-gallery" key={gallery.id}>
                    <BalconyPhotoGroup title={chapter.title} photos={gallery.photos} presentation={gallery.presentation} onOpen={(photo, trigger) => openPhoto(photo, gallery.photos, trigger)} />
                  </div>
                ))}
              </section>
            ))}
          </GalleryThumbnailLookAhead>
        </GalleryThumbnailsPaused>
      </galleryImages.Provider>

      <AdvancedPhotoLightbox
        storyCoverIds={storyCoverIds}
        prioritizeCurrentPhoto
        photos={lightboxState?.photos ?? []}
        index={lightboxState?.index ?? -1}
        openingPreview={openingPreview.current}
        onClose={() => setLightboxState(null)}
        onNavigate={(index) => {
          if (!lightboxState) return;
          setLightboxState({ photos: lightboxState.photos, index });
        }}
        photoMeta={photoMeta}
        photoStories={photoStories}
        shareUrl={lightboxState ? `${window.location.origin}${photoPath(lightboxState.photos[lightboxState.index])}` : undefined}
      />
    </article>
  );
}

export function BalconyPhotoGroup({ photos, presentation, title, homepageSection, onOpen }: Pick<BalconyGallery<Photo>, "photos" | "presentation"> & {
  title: string;
  homepageSection?: string;
  onOpen: (photo: Photo, trigger: HTMLButtonElement) => void;
}) {
  if (photos.length === 1 && presentation === "carousel") {
    return (
      <div className="balcony-carousel balcony-carousel--single">
        <PhotoButton
          photo={photos[0]}
          className="balcony-carousel-main"
          sizes="(max-width: 900px) 100vw, 92vw"
          src={sizedImageUrl(photos[0].src, 1500, 82)}
          srcSet={imageSrcSet(photos[0].src, [480, 800, 1100, 1440, 1700], 82)}
          onOpen={onOpen}
        />
      </div>
    );
  }

  if (presentation === "carousel") {
    return <BalconyCarousel title={title} photos={photos} onOpen={onOpen} />;
  }

  if (presentation === "portraitRail") {
    return (
      <div className="balcony-portrait-row" role="group" aria-label={`${title} portrait photos`}>
        {photos.map((photo, index) => (
          <PhotoButton key={photo.id} photo={photo} className="balcony-portrait-photo"
            homepageSlot={homepageSection ? `${homepageSection}:photo:${index}` : undefined}
            srcSet={imageSrcSet(photo.src, [320, 400, 480, 640, 800, 960, 1200])}
            sizes="auto, (max-width: 640px) max(245px, 78vw), (max-width: 1000px) max(230px, calc(25vw - 9px)), max(260px, calc(25vw - 9px))" onOpen={onOpen} />
        ))}
      </div>
    );
  }

  if (presentation === "grid" || presentation === "leadGrid") {
    const featured = presentation === "leadGrid";
    return (
      <div className={`balcony-grid${featured ? " balcony-grid--wide" : ""}`} role="group" aria-label={`${title} photo grid`}>
        {photos.map((photo, index) => {
          const wide = featured && (index === 0 || (index === photos.length - 1 && photos.length % 2 === 0));
          return (
            <PhotoButton
              key={photo.id}
              photo={photo}
              className={`balcony-grid-photo${wide ? " balcony-grid-photo--wide" : ""}`}
              homepageSlot={homepageSection ? `${homepageSection}:photo:${index}` : undefined}
              src={sizedImageUrl(photo.src, wide ? 1700 : 900, 82)}
              srcSet={imageSrcSet(photo.src, wide ? [480, 800, 1100, 1440, 1700, 2200] : [400, 640, 900, 1300], 82)}
              sizes={wide ? "100vw" : featured ? "50vw" : "(max-width: 700px) 100vw, 50vw"}
              onOpen={onOpen}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div className="balcony-final-stack" role="group" aria-label={`${title} photo stack`}>
      {photos.map((photo, index) => (
        <PhotoButton
          key={photo.id}
          photo={photo}
          className={index === 0 ? "balcony-final-photo balcony-final-photo--large" : "balcony-final-photo"}
          src={sizedImageUrl(photo.src, 1800, 82)}
          srcSet={imageSrcSet(photo.src, [480, 800, 1200, 1600, 2000, 2400], 82)}
          sizes="100vw"
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
