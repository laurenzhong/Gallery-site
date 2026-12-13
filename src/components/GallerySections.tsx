import { lazy, Suspense, useContext, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Photo } from "../data/photos";
import type { HomepageContentSection, HomepageLayout } from "../lib/homepageLayout";
import { homeGalleryJpegWidths } from "../lib/publishedPrints";
import { featureCardSizes, squareRailSizes } from "../lib/photoSizes";
import { coverPrints, homeFormatSrcSet, publishedAssetName, imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { DocumentPrintFormats } from "../lib/printFormats";
import { enablePinnedGalleryScroll } from "../lib/pinnedGalleryScroll";
import { revealOnScroll } from "../lib/revealOnScroll";
import { LandscapeSection } from "./LandscapeSection";
import { GalleryThumbnail, GalleryThumbnailsPaused, HomepagePhotoLoading } from "./GalleryThumbnail";
import { PanoramaGallery } from "./PanoramaGallery";
import { FeaturedExhibition } from "./FeaturedExhibition";

const BalconyPhotoGroup = lazy(() => import("./BalconyView").then((module) => ({ default: module.BalconyPhotoGroup })));

export { DocumentPrintFormats } from "../lib/printFormats";

type OpenGalleryPhoto = (photo: Photo, lightboxPhotos: Photo[]) => void;

type GallerySectionsProps = {
  photos: Photo[];
  homepageLayout?: HomepageLayout;
  onOpen: OpenGalleryPhoto;
};

type PhotoGroup = {
  id: string;
  title: string;
  photos: Photo[];
  variant?: "square" | "cinema" | "mixed";
};

const byCategory = (photos: Photo[], category: string, count: number, offset = 0) =>
  photos.filter((photo) => photo.category === category).slice(offset, offset + count);

const byAspect = (photos: Photo[], kind: "landscape" | "portrait" | "square") =>
  photos.filter((photo) => {
    const ratio = photo.width / photo.height;
    if (kind === "landscape") return ratio > 1.2;
    if (kind === "portrait") return ratio < 0.82;
    return ratio >= 0.82 && ratio <= 1.2;
  });

const landscapeOnly = (items: Photo[]) => items.filter((photo) => photo.width / photo.height > 1.2);

const byFilenames = (photos: Photo[], filenames: string[]) =>
  filenames.flatMap((filename) => {
    const photo = photos.find((item) => item.filename === filename);
    return photo ? [photo] : [];
  });

const configuredPhotos = (layout: HomepageLayout | undefined, photos: Photo[] | undefined, fallback: Photo[]) =>
  layout ? (photos ?? []) : fallback;

function uniquePhotos(...groups: Photo[][]) {
  const seen = new Set<string>();
  return groups.flat().filter((photo) => {
    if (seen.has(photo.id)) return false;
    seen.add(photo.id);
    return true;
  });
}

function railPreview(photo: Photo) {
  const preview = photo.previewSrc || sizedImageUrl(photo.src, 160, 72);
  return preview !== photo.src ? `url(${JSON.stringify(preview)})` : undefined;
}

function GalleryRail({
  group,
  onOpen,
  showTitle = true,
  description,
  scrollWithVerticalInput = false,
  followingBanner,
}: {
  group: PhotoGroup;
  onOpen: OpenGalleryPhoto;
  showTitle?: boolean;
  description?: string;
  scrollWithVerticalInput?: boolean;
  followingBanner?: ReactNode;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const paused = useContext(GalleryThumbnailsPaused);

  useEffect(() => {
    const rail = railRef.current;
    if (!scrollWithVerticalInput || !rail || paused || !window.IntersectionObserver) return;

    // The viewport observer cannot see through the rail's clipped edges.
    // Warm small prints on either side, leaving full images to the normal queue.
    const frames = Array.from(rail.querySelectorAll<HTMLButtonElement>(".rail-photo"));
    const prepare = (frame: HTMLButtonElement, index: number) => {
      const image = frame.querySelector("img");
      if (frame.style.backgroundImage || (image?.complete && image.naturalWidth)) return;
      const photo = group.photos[index];
      if (photo) frame.style.backgroundImage = railPreview(photo) ?? "";
    };
    const across = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        across.unobserve(target);
        const frame = target as HTMLButtonElement;
        prepare(frame, frames.indexOf(frame));
      }
    }, { root: rail, rootMargin: "0px 540px" });

    let warm: number | undefined;
    const approach = new IntersectionObserver(([entry]) => {
      window.clearTimeout(warm);
      if (!entry.isIntersecting) {
        across.disconnect();
        return;
      }
      frames.forEach(frame => across.observe(frame));
      // A quick swipe can cross a short sequence in less than one round trip.
      if (frames.length <= 8) warm = window.setTimeout(() => frames.forEach(prepare), 850);
    }, { rootMargin: "280px 0px" });
    approach.observe(rail);
    return () => {
      window.clearTimeout(warm);
      approach.disconnect();
      across.disconnect();
      frames.forEach(frame => frame.style.removeProperty("background-image"));
    };
  }, [scrollWithVerticalInput, group.photos, paused]);

  useEffect(() => {
    const rail = railRef.current;
    const stage = stageRef.current;
    const frame = frameRef.current;
    if (!scrollWithVerticalInput || !rail || !stage || !frame) return;

    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    let disableScroll: (() => void) | undefined;
    const attachScroll = () => {
      disableScroll?.();
      disableScroll = motion.matches
        ? enablePinnedGalleryScroll(stage, frame, rail)
        : undefined;
    };

    attachScroll();
    if (!window.scrollY && location.hash.slice(1) === group.id) {
      document.getElementById(group.id)?.scrollIntoView({ behavior: "instant" });
    }
    motion.addEventListener("change", attachScroll);
    return () => {
      motion.removeEventListener("change", attachScroll);
      disableScroll?.();
    };
  }, [scrollWithVerticalInput, group.id, group.photos.length]);

  const gallery = (
    <section
      className="collection-section"
      id={group.id}
      aria-label={showTitle ? undefined : `${group.title} gallery`}
      aria-labelledby={showTitle ? `${group.id}-title` : undefined}
    >
      {showTitle ? (
        <div className="section-title-row">
          <h2 ref={revealOnScroll} id={`${group.id}-title`}>{group.title}</h2>
        </div>
      ) : null}
      {description ? <p className="page-module-description">{description}</p> : null}

      <div
        ref={railRef}
        className={`gallery-rail gallery-rail--${group.variant ?? "cinema"}${scrollWithVerticalInput ? " gallery-rail--vertical-input" : ""}`}
      >
        {group.photos.map((photo, index) => (
          <button
            type="button"
            className="rail-photo"
            key={`${group.id}-${photo.id}`}
            style={scrollWithVerticalInput && index < 2
              ? { "--rail-entry-preview": railPreview(photo) } as CSSProperties
              : undefined}
            onClick={() => onOpen(photo, group.photos)}
            aria-label={`Open ${group.title} ${photo.title}`}
          >
            <GalleryThumbnail
              homepageSlot={`${group.id}:rail:${index}`}
              src={sizedImageUrl(photo.src, group.variant === "square" ? 720 : 980)}
              srcSet={imageSrcSet(photo.src, group.variant === "square" ? [480, 640, 960, 1400, 1920] : [640, 980, 1320])}
              sizes={group.variant === "square" ? squareRailSizes(photo) : "(max-width: 640px) 82vw, 34vw"}
              alt={`${photo.category} ${photo.title}`}
              loading="lazy"
              decoding="async"
            />
          </button>
        ))}
      </div>
    </section>
  );

  return scrollWithVerticalInput ? (
    <div className="gallery-rail-stage" ref={stageRef}>
      <div className="gallery-rail-stage-frame" ref={frameRef}>
        {gallery}
        {followingBanner}
      </div>
    </div>
  ) : gallery;
}

function BannerImage({
  photo,
  onOpen,
  homepageSlot,
  href,
  label,
}: {
  photo: Photo | undefined;
  onOpen: OpenGalleryPhoto;
  homepageSlot?: string;
  href?: string;
  label?: string;
}) {
  const documentFormats = useContext(DocumentPrintFormats);
  if (!photo) return null;
  const frame = publishedAssetName(photo.src);
  const formats = documentFormats ?? (typeof window !== "undefined" ? window.__photographyEntry?.formats : undefined);
  const avifSrcSet = homeFormatSrcSet(photo.src, formats);

  const image = (
      <GalleryThumbnail
        homepageSlot={homepageSlot}
        src={sizedImageUrl(photo.src, 1800, 84)}
        srcSet={avifSrcSet ?? imageSrcSet(photo.src, [900, 1400, 2000], 84)}
        sizes="100vw"
        alt={photo.altText || `${photo.category} ${photo.title}`}
        loading="lazy"
        decoding="async"
      />
  );
  return href ? (
    <a className="wide-banner" data-home-frame={frame} href={href} aria-label={label || photo.title}>{image}{label && <span className="page-module-link-label">{label}</span>}</a>
  ) : (
    <button type="button" className="wide-banner" data-home-frame={frame} onClick={() => onOpen(photo, [photo])} aria-label={`Open ${photo.title}`}>{image}</button>
  );
}

function referenceImageLayout(className: string) {
  if (className === "plants-reference-square") {
    return { width: 480, widths: [160, 240, 320, 400, 480, 640, 820, 1066], sizes: "auto, calc(25vw - 3px)" };
  }
  if (className.includes("full")) {
    const sizes = className.includes("--portrait")
      ? "auto, (max-width: 640px) 100vw, min(62vw, 760px)"
      : "auto, 100vw";
    return { width: 1800, widths: [640, 990, 1440, 1800, 1920, 2340], sizes };
  }
  if (className.includes("banner")) return { width: 1800, widths: [990, 1800, 2340], sizes: "100vw" };
  const width = className.includes("feature") ? 1200 : 820;
  return { width, widths: [Math.round(width * 0.55), width, Math.round(width * 1.3)], sizes: "(max-width: 640px) 100vw, 50vw" };
}

function ReferencePhoto({
  photo,
  lightboxPhotos = [photo],
  onOpen,
  className,
  homepageSlot,
  loading = "lazy",
  href,
  label,
  galleryJpegWidths,
}: {
  photo: Photo;
  lightboxPhotos?: Photo[];
  onOpen: GallerySectionsProps["onOpen"];
  className: string;
  homepageSlot?: string;
  loading?: "eager" | "lazy";
  href?: string;
  label?: string;
  galleryJpegWidths?: readonly number[];
}) {
  const { width, widths, sizes } = referenceImageLayout(className);
  const previewFrame = className.startsWith("plants-reference-full") || className === "plants-reference-square";
  const asset = previewFrame ? publishedAssetName(photo.src) : undefined;
  const bannerFrame = className === "plants-reference-banner" ? publishedAssetName(photo.src) : undefined;
  const prints = useContext(DocumentPrintFormats) ?? (typeof window !== "undefined" ? window.__photographyEntry?.formats : undefined);
  const modernSrcSet = homeFormatSrcSet(photo.src, prints);
  const image = (
      <GalleryThumbnail
        homepageSlot={homepageSlot}
        src={sizedImageUrl(photo.src, width)}
        srcSet={modernSrcSet || imageSrcSet(photo.src, widths, 82, galleryJpegWidths)}
        sizes={sizes}
        alt={photo.altText || `${photo.category} ${photo.title}`}
        width={photo.width}
        height={photo.height}
        loading={loading}
        decoding="async"
      />
  );
  const classes = `plants-reference-photo ${className}`;
  return href ? (
    <a className={classes} data-home-frame={bannerFrame} href={href} aria-label={label || photo.title}>{image}{label && <span className="page-module-link-label">{label}</span>}</a>
  ) : (
    <button type="button" className={classes} data-print={asset} data-home-frame={bannerFrame} onClick={() => onOpen(photo, lightboxPhotos)} aria-label={`Open ${photo.category} ${photo.title}`}>
      {image}
    </button>
  );
}

function PlantsReferenceLayout({
  id,
  title,
  heroPhoto,
  carouselPhotos,
  featurePhoto,
  stackPhotos,
  squarePhotos,
  onOpen,
}: {
  id: string;
  title: string;
  heroPhoto: Photo;
  carouselPhotos: Photo[];
  featurePhoto?: Photo;
  stackPhotos: Photo[];
  squarePhotos: Photo[];
  onOpen: OpenGalleryPhoto;
}) {
  return (
    <section className="plants-reference" id={id} aria-label={`${title} gallery`}>
      <ReferencePhoto
        photo={heroPhoto}
        onOpen={onOpen}
        className="plants-reference-banner"
        loading="eager"
      />

      <LandscapeSection
        id={`${id}-carousel`}
        title={`${title} carousel`}
        photos={carouselPhotos}
        showTitle={false}
        className="plants-reference-carousel"
        filterLandscape={false}
        deferAutoplayUntilLoad
        onOpen={onOpen}
      />

      {featurePhoto ? (
        <div className="plants-reference-feature" aria-label={`${title} feature`}>
          <ReferencePhoto
            photo={featurePhoto}
            onOpen={onOpen}
            className="plants-reference-feature-photo"
          />
        </div>
      ) : null}

      <div className="plants-reference-stack" aria-label={`${title} full-width gallery`}>
        {stackPhotos.map((photo) => {
          const ratio = photo.width / photo.height;
          const sizeClass =
            ratio < 0.82
              ? "plants-reference-full--portrait"
              : ratio > 1.2
                ? "plants-reference-full--wide"
                : "plants-reference-full--four-three";

          return (
            <ReferencePhoto
              key={`plants-stack-${photo.id}`}
              photo={photo}
              lightboxPhotos={stackPhotos}
              onOpen={onOpen}
              className={`plants-reference-full ${sizeClass}`}
            />
          );
        })}
      </div>

      <div className="plants-reference-squares" aria-label={`${title} square gallery`}>
        {squarePhotos.map((photo) => (
          <ReferencePhoto
            key={`plants-square-${photo.id}`}
            photo={photo}
            lightboxPhotos={squarePhotos}
            onOpen={onOpen}
            className="plants-reference-square"
          />
        ))}
      </div>
    </section>
  );
}

function SectionTitle({ title, description }: { title?: string; description?: string }) {
  if (!title && !description) return null;
  return (
    <>
      {title && <div className="section-title-row section-title-row--compact"><h2 ref={revealOnScroll}>{title}</h2></div>}
      {description && <p className="page-module-description">{description}</p>}
    </>
  );
}

function FeatureCardImage({ photo, title, count, homepageSlot }: { photo: Photo; title: string; count: number; homepageSlot?: string }) {
  const [loaded, setLoaded] = useState(false);
  const documentFormats = useContext(DocumentPrintFormats);
  const formats = documentFormats ?? (typeof window !== "undefined" ? window.__photographyEntry?.formats : undefined);
  const cardSrcSet = homeFormatSrcSet(photo.src, formats, 1200);
  const homepage = useContext(HomepagePhotoLoading);
  // A newly selected card may already have archive prints but no home
  // renditions yet. Keep AVIF separate from the native fallback then too.
  const prints = homepage && homepageSlot ? coverPrints(photo.src) : undefined;

  // Production uses Sanity and does not include the local source photos.
  if (import.meta.env.PROD && photo.src.startsWith("/photos/")) return null;

  return (
    <GalleryThumbnail
      homepageSlot={homepageSlot}
      src={sizedImageUrl(photo.src, 900, 82)}
      homepageAvif={prints ? cardSrcSet ?? prints.avif : undefined}
      srcSet={prints?.fallback ?? cardSrcSet ?? imageSrcSet(photo.src, [520, 820, 1100], 82)}
      sizes={featureCardSizes(photo, count)}
      alt={photo.altText || `${title} ${photo.title}`}
      width={photo.width}
      height={photo.height}
      loading="lazy"
      fetchPriority="low"
      decoding="async"
      data-loaded={loaded}
      onLoad={() => setLoaded(true)}
      onError={() => setLoaded(false)}
    />
  );
}

function isQuietRail(section: HomepageContentSection | undefined) {
  return section?.kind === "gallery" && section.presentation === "squareRail" && section.slotKey === "quiet";
}

function HomepageBanner({ section, onOpen, home = false }: {
  section: Extract<HomepageContentSection, { kind: "banner" }>;
  onOpen: GallerySectionsProps["onOpen"];
  home?: boolean;
}) {
  if (section.slotKey === "harbor") {
    return (
      <section className="plants-reference" id={section.id} aria-label={`${section.title ?? "Harbor"} gallery`}>
        <SectionTitle title={section.title} description={section.description} />
        <ReferencePhoto photo={section.photo} onOpen={onOpen} className="plants-reference-banner"
          galleryJpegWidths={home ? homeGalleryJpegWidths.harbor : undefined}
          homepageSlot={`${section.id}:banner`} href={section.href} label={section.linkLabel} />
      </section>
    );
  }

  return (
    <section id={section.id} aria-label={section.title ?? "Banner"}>
      <SectionTitle title={section.title} description={section.description} />
      <BannerImage photo={section.photo} onOpen={onOpen} homepageSlot={`${section.id}:banner`} href={section.href} label={section.linkLabel} />
    </section>
  );
}

export function PageSections({
  sections,
  onOpen,
  home = false,
  PhotoGroup = BalconyPhotoGroup,
}: {
  sections: HomepageContentSection[];
  onOpen: OpenGalleryPhoto;
  home?: boolean;
  PhotoGroup?: React.ComponentType<React.ComponentProps<typeof BalconyPhotoGroup>>;
}) {
  if (!sections.length) return null;
  const featured = home ? sections.find(section => section.kind === "featureCards") : undefined;
  const firstCarousel = home ? sections.find((section) => section.kind === "gallery" && section.presentation === "landscapeCarousel") : undefined;
  return (
    <section className="reference-content" id={home ? "photography" : "page-photo-modules"} aria-label={home ? "Photography archive" : "Photo collections"}>
      {home && !featured && <FeaturedExhibition />}
      {sections.map((section, index) => {
        if (section.kind === "featureCards") {
          return (
            <section id={section.id} aria-label={section.title ?? "Featured photography groups"} key={section.id}>
              <SectionTitle title={section.id === "content-home-featured" && section.title === "Featured photography groups" ? undefined : section.title} description={section.description} />
              <div className="feature-grid" data-card-count={section.cards.length}>{section.cards.map((card, cardIndex) => {
                const preview = home ? publishedAssetName(card.photo.src) : undefined;
                const cardContent = (
                  <>
                    <FeatureCardImage key={card.photo.src} photo={card.photo} title={card.title} count={section.cards.length} homepageSlot={`${section.id}:card:${cardIndex}`} />
                    <span ref={revealOnScroll}>{card.title}{card.href && card.linkLabel && <small>{card.linkLabel}</small>}</span>
                  </>
                );

                return card.href ? (
                  <a className="feature-card feature-card--link" data-print={preview} href={card.href} key={card.id}>
                    {cardContent}
                  </a>
                ) : (
                  <button className="feature-card feature-card--link" data-print={preview} type="button" onClick={() => onOpen(card.photo, [card.photo])} key={card.id}>
                    {cardContent}
                  </button>
                );
              })}</div>
              {section === featured && <FeaturedExhibition />}
            </section>
          );
        }

        if (section.kind === "banner") {
          if (home && section.slotKey === "bannerOne" && isQuietRail(sections[index - 1])) return null;
          return <HomepageBanner section={section} onOpen={onOpen} home={home} key={section.id} />;
        }

        if (section.presentation === "panorama") {
          const [photo] = section.photos;
          if (!photo) return null;
          return (
            <section className="page-module-panorama" id={section.id} key={section.id} aria-label={section.title ?? "Panorama"}>
              <SectionTitle title={section.title} description={section.description} />
              <PanoramaGallery photo={photo} onOpen={() => onOpen(photo, [photo])} />
            </section>
          );
        }

        if (section.presentation === "landscapeCarousel") {
          return (
            <LandscapeSection
              id={section.id}
              key={section.id}
              title={section.title ?? "Gallery"}
              photos={section.photos}
              description={section.description}
              prioritizeFirst={section === firstCarousel}
              autoplayThreshold={home && isQuietRail(sections[index + 1]) ? 0.5 : undefined}
              showSelectedThumbnail={home && section.slotKey === "city"}
              galleryJpegWidths={home && section.slotKey === "city" ? homeGalleryJpegWidths.city : undefined}
              deferAutoplayUntilLoad={home}
              showTitle={Boolean(section.title && !(section.slotKey === "harborCarousel" && section.title === "carousel"))}
              filterLandscape={false}
              onOpen={onOpen}
            />
          );
        }

        if (section.presentation === "squareRail") {
          const pinnedOnMobile = home && isQuietRail(section);
          const next = sections[index + 1];
          const followingBanner = pinnedOnMobile && next?.kind === "banner" && next.slotKey === "bannerOne"
            ? <HomepageBanner section={next} onOpen={onOpen} />
            : undefined;

          return (
            <GalleryRail
              key={section.id}
              group={{ id: section.id, title: section.title ?? "Gallery", photos: section.photos, variant: "square" }}
              onOpen={onOpen}
              showTitle={Boolean(section.title && !(pinnedOnMobile && section.title === "Quiet moments"))}
              description={section.description}
              scrollWithVerticalInput={pinnedOnMobile}
              followingBanner={followingBanner}
            />
          );
        }

        if (section.presentation === "portraitRail" || section.presentation === "grid" || section.presentation === "leadGrid") {
          return (
            <section className="balcony-gallery page-module-balcony-gallery" id={section.id} key={section.id} aria-label={section.title ?? "Photo gallery"}>
              <SectionTitle title={section.title} description={section.description} />
              <Suspense fallback={null}>
                <PhotoGroup title={section.title ?? "Gallery"} presentation={section.presentation}
                  homepageSection={home ? section.id : undefined} photos={section.photos} onOpen={(photo) => onOpen(photo, section.photos)} />
              </Suspense>
            </section>
          );
        }

        if (section.presentation === "stack") {
          return (
            <section className="plants-reference" id={section.id} key={section.id} aria-label={`${section.title ?? "Gallery"} stack`}>
              <SectionTitle title={section.title} description={section.description} />
              <div className="plants-reference-stack">
                {section.photos.map((photo, photoIndex) => {
                  const ratio = photo.width / photo.height;
                  const sizeClass =
                    ratio < 0.82
                      ? "plants-reference-full--portrait"
                      : ratio > 1.2
                        ? "plants-reference-full--wide"
                        : "plants-reference-full--four-three";
                  return (
                    <ReferencePhoto
                      key={`${section.id}-${photo.id}`}
                      photo={photo}
                      homepageSlot={`${section.id}:stack:${photoIndex}`}
                      lightboxPhotos={section.photos}
                      onOpen={onOpen}
                      className={`plants-reference-full ${sizeClass}`}
                    />
                  );
                })}
              </div>
            </section>
          );
        }

        return (
          <section className="plants-reference" id={section.id} key={section.id} aria-label={`${section.title ?? "Gallery"} square gallery`}>
            <SectionTitle title={section.title} description={section.description} />
            <div className="plants-reference-squares">
              {section.photos.map((photo, photoIndex) => (
                <ReferencePhoto
                  key={`${section.id}-${photo.id}`}
                  photo={photo}
                  homepageSlot={`${section.id}:square:${photoIndex}`}
                  lightboxPhotos={section.photos}
                  onOpen={onOpen}
                  className="plants-reference-square"
                />
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}

export function GallerySections({ photos, homepageLayout, onOpen }: GallerySectionsProps) {
  const landscapeCandidates = uniquePhotos(
    byCategory(photos, "山野", 9),
    byCategory(photos, "日出日落", 8),
    byCategory(photos, "河流", 2),
    byCategory(photos, "海洋", 3),
  );
  const landscape = uniquePhotos(landscapeOnly(landscapeCandidates), landscapeCandidates);
  const cityCandidates = uniquePhotos(byCategory(photos, "石塘度假区", 18), byCategory(photos, "建筑", 2));
  const city = uniquePhotos(landscapeOnly(cityCandidates), cityCandidates);
  const harborCandidates = uniquePhotos(
    byCategory(photos, "harbor", 18),
    byCategory(photos, "Harbor", 18),
    byCategory(photos, "海洋", 3),
    byCategory(photos, "石塘度假区", 8),
  );
  const legacyPlantFallback = uniquePhotos(byCategory(photos, "花朵", 9), byCategory(photos, "森林", 5));
  const plants = uniquePhotos(landscapeOnly(harborCandidates), harborCandidates, landscapeOnly(legacyPlantFallback), legacyPlantFallback);
  const squareSet = byAspect(photos, "square").slice(0, 8);
  const mixedArchive = uniquePhotos(byAspect(photos, "portrait"), byAspect(photos, "landscape"), photos).slice(0, 30);

  const fallbackFeatureCards = [
    {
      id: "balcony-view",
      title: "Balcony View",
      photo: photos.find((photo) => photo.filename === "DSC_0243.JPG") ?? city[0] ?? photos[0],
      href: "/photobalcony",
    },
    { id: "auckland", title: "Auckland", photo: byCategory(photos, "海洋", 1)[0] ?? landscape[0] ?? photos[0] },
    { id: "australia", title: "Australia", photo: landscape[1] ?? landscape[0] ?? photos[0] },
  ];
  const featureCards = fallbackFeatureCards.map((fallbackCard, index) => {
    const configuredCard = homepageLayout?.featureCards?.[index];

    return configuredCard
      ? {
          id: fallbackCard.id,
          title: configuredCard.title,
          photo: configuredCard.photo,
          href: configuredCard.href,
        }
      : fallbackCard;
  });

  const groups: PhotoGroup[] = [
    {
      id: "landscape",
      title: "Landscape",
      photos: configuredPhotos(homepageLayout, homepageLayout?.landscapePhotos, landscape.slice(0, 24)),
      variant: "cinema",
    },
    {
      id: "quiet",
      title: "Quiet moments",
      photos: configuredPhotos(homepageLayout, homepageLayout?.quietPhotos, squareSet.length ? squareSet : plants.slice(0, 8)),
      variant: "square",
    },
    {
      id: "city",
      title: "City",
      photos: configuredPhotos(homepageLayout, homepageLayout?.cityPhotos, city.slice(0, 22)),
      variant: "cinema",
    },
    {
      id: "plants",
      title: "Harbor",
      photos: configuredPhotos(homepageLayout, homepageLayout?.plantsCarouselPhotos, plants.slice(0, 18)),
      variant: "cinema",
    },
  ];

  const bannerOne = homepageLayout?.bannerOnePhoto ?? byCategory(photos, "石塘度假区", 1, 8)[0] ?? city[0];
  const plantLandscapePhotos = byAspect(plants, "landscape");
  const plantPortraitPhotos = byAspect(plants, "portrait");
  const bannerTwo =
    homepageLayout?.plantsHeroPhoto ??
    photos.find((photo) => photo.filename === "DSC_5026.JPG") ??
    photos.find((photo) => photo.filename === "DSC_0555.JPG") ??
    plantLandscapePhotos[0] ??
    plants[0];
  const plantCarouselPhotos = groups[3].photos;
  const plantStackPhotos = configuredPhotos(
    homepageLayout,
    homepageLayout?.plantsStackPhotos,
    byFilenames(photos, ["DSC_3343.JPG", "DSC_2952.JPG", "DSC_3247.JPG", "DSC_0243.JPG", "DSC_0257.JPG"]),
  );
  const plantFeaturePhoto =
    homepageLayout?.plantsFeaturePhoto ??
    photos.find((photo) => photo.filename === "52f66c_f3b6720d4f004573ab558814dd14c842~mv2.avif");
  const plantSquarePhotos = configuredPhotos(
    homepageLayout,
    homepageLayout?.plantsSquarePhotos,
    uniquePhotos(plantPortraitPhotos.slice(1), plantLandscapePhotos.slice(8), mixedArchive).slice(0, 8),
  );

  return (
    <section className="reference-content" id="photography" aria-label="Photography archive">
      <div className="feature-grid" aria-label="Featured photography groups">
        {featureCards.map(({ id, title, photo, href }) => {
          const cardContent = (
            <>
              <FeatureCardImage key={photo.src} photo={photo} title={title} count={featureCards.length} />
              <span ref={revealOnScroll}>{title}</span>
            </>
          );

          return href ? (
            <a className="feature-card feature-card--link" href={href} key={id} aria-label={title}>
              {cardContent}
            </a>
          ) : (
            <div className="feature-card" key={id} aria-label={title}>
              {cardContent}
            </div>
          );
        })}
      </div>

      <FeaturedExhibition />
      <LandscapeSection
        id={groups[0].id}
        title={groups[0].title}
        photos={groups[0].photos}
        prioritizeFirst
        autoplayThreshold={0.5}
        deferAutoplayUntilLoad
        onOpen={onOpen}
      />
      <GalleryRail
        group={groups[1]}
        onOpen={onOpen}
        showTitle={false}
        scrollWithVerticalInput
        followingBanner={<BannerImage photo={bannerOne} onOpen={onOpen} />}
      />
      <LandscapeSection
        id={groups[2].id}
        showSelectedThumbnail
        title={groups[2].title}
        photos={groups[2].photos}
        filterLandscape={false}
        deferAutoplayUntilLoad
        onOpen={onOpen}
      />
      <div className="section-title-row section-title-row--compact">
        <h2>Harbor</h2>
      </div>
      {bannerTwo ? (
        <PlantsReferenceLayout
          id={groups[3].id}
          title={groups[3].title}
          heroPhoto={bannerTwo}
          carouselPhotos={plantCarouselPhotos}
          featurePhoto={plantFeaturePhoto}
          stackPhotos={plantStackPhotos}
          squarePhotos={plantSquarePhotos}
          onOpen={onOpen}
        />
      ) : null}
    </section>
  );
}
