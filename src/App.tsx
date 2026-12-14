import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AdvancedPhotoLightbox } from "./components/AdvancedPhotoLightbox";
import { GalleryThumbnailsPaused, HomepagePhotoLoading, ScheduleVisiblePhotos } from "./components/GalleryThumbnail";
import { CmsSourceBadge } from "./components/CmsSourceBadge";
import { Footer } from "./components/Footer";
import { GallerySections, PageSections } from "./components/GallerySections";
import { Header } from "./components/Header";
import { RoutePending } from "./components/RoutePending";
import "./components/YearArchive.css";
import "./components/pageModules.css";
import { exhibitionHref } from "./data/exhibitions";
import { AtlasContext, ExhibitionContext, useGalleryFeatures } from "./lib/useGalleryFeatures";
import { featureDraftParam } from "./lib/galleryFeatureQuery";
import { explorePage } from "./lib/exploreRooms";
import type { Photo } from "./data/photos";
import { useGalleryContent, useCatalogPhotoDetail } from "./lib/galleryContent";
import { homeHeroImage, imageSrcSet, sizedImageUrl } from "./lib/imageUrl";
import { galleryImageCdnEnabled } from "./lib/photoDelivery";
import { adaptPageContent, photosForPlacement } from "./lib/pageContentAdapter";
import { contentPageKey, usesPublishedPageContent } from "./lib/pageContentPages";
import { pageDraftParameter, usePageDraftPreview } from "./lib/pageDraftPreview";
import { usePageContentPreview } from "./lib/pageContentPreview";
import { findPublishedStory, isKnownPagePath, photoRouteIndex, photoPath, referringStoryUrl } from "./lib/routes";
import { isStudioPreview, useStudioPreview } from "./lib/studioPreview";

const About = lazy(() => import("./components/About").then((module) => ({ default: module.About })));
const AgarunAtlasExperiment = lazy(() => import("./components/AgarunAtlasExperiment").then((module) => ({ default: module.AgarunAtlasExperiment })));
const BalconyView = lazy(() => import("./components/BalconyView").then((module) => ({ default: module.BalconyView })));
const GpxTrailDemoExperiment = lazy(() => import("./components/GpxTrailDemoExperiment").then((module) => ({ default: module.GpxTrailDemoExperiment })));
const ExperimentIndex = lazy(() => import("./components/ExperimentIndex").then((module) => ({ default: module.ExperimentIndex })));
const JourneyMapExperiment = lazy(() => import("./components/JourneyMapExperiment").then((module) => ({ default: module.JourneyMapExperiment })));
const LookButNoStoppingExperiment = lazy(() => import("./components/LookButNoStoppingExperiment").then((module) => ({ default: module.LookButNoStoppingExperiment })));
const Journal = lazy(() => import("./components/Journal").then((module) => ({ default: module.Journal })));
const MetroExperiment = lazy(() => import("./components/MetroExperiment").then((module) => ({ default: module.MetroExperiment })));
const MapHubDemo = lazy(() => import("./components/MapHubDemo").then((module) => ({ default: module.MapHubDemo })));
const PhotoMapExperiment = lazy(() => import("./components/PhotoMapExperiment").then((module) => ({ default: module.PhotoMapExperiment })));
const PhotographyArchiveExperiment = lazy(() => import("./components/PhotographyArchiveExperiment").then((module) => ({ default: module.PhotographyArchiveExperiment })));
const ReferenceArchiveExperiment = lazy(() => import("./components/ReferenceArchiveExperiment").then((module) => ({ default: module.ReferenceArchiveExperiment })));
const SashaKurmazExperiment = lazy(() => import("./components/SashaKurmazExperiment").then((module) => ({ default: module.SashaKurmazExperiment })));
const PhotoStory = lazy(() => import("./components/PhotoStory").then((module) => ({ default: module.PhotoStory })));
const StoryDetail = lazy(() => import("./components/StoryDetail").then((module) => ({ default: module.StoryDetail })));
const TrailRouteExperiment = lazy(() => import("./components/TrailRouteExperiment").then((module) => ({ default: module.TrailRouteExperiment })));
const VisualEditingBridge = lazy(() => import("./components/VisualEditingBridge").then((module) => ({ default: module.VisualEditingBridge })));

const PhotoMapMapLibreExperiment = lazy(() =>
  import("./components/PhotoMapMapLibreExperiment").then((module) => ({ default: module.PhotoMapMapLibreExperiment })),
);
const ArchiveSnapshot = lazy(() => import("./components/ArchiveSnapshot"));
const Exhibition = lazy(() => import("./components/Exhibition"));
const Exhibitions = lazy(() => import("./components/Exhibitions"));
const FieldReader = lazy(() => import("./components/fieldReader/FieldReader").then(({ FieldReader }) => ({ default: FieldReader })));
const LazyExplore = lazy(() => import("./components/explore/Explore"));
const ClockReader = lazy(() => import("./components/explore/ClockReader"));
const YearArchiveExperiment = lazy(() => import("./components/YearArchiveExperiment"));

const SITE_TITLE = "Queenstown.top | Photography";
const DEFAULT_DESCRIPTION =
  "Queenstown.top 是 JiaKaiZhong 的摄影档案，记录山野、海港、森林、城市边缘与旅行片段。";

type GalleryHistory = { returnPath: string; photoIds: string[]; selectedId?: string };

function lightboxFromHistory(photos: Photo[], slug: string, entry?: GalleryHistory) {
  if (!Array.isArray(entry?.photoIds)) {
    const index = photoRouteIndex(photos, slug);
    return index >= 0 ? { photos, index } : null;
  }

  const photosById = new Map(photos.map((photo) => [photo.id, photo]));
  const group = entry.photoIds.flatMap((id) => photosById.get(id) ?? []);
  const index = photoRouteIndex(group, slug, entry.selectedId);
  if (index >= 0) return { photos: group, index };

  const photo = photos[photoRouteIndex(photos, slug, entry.selectedId)];
  return photo ? { photos: [photo], index: 0 } : null;
}

function setMeta(name: string, content: string, attribute: "name" | "property" = "name") {
  let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${name}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, name);
    document.head.append(tag);
  }
  tag.content = content;
}

function detailSlug(path: string, prefix: string) {
  if (!path.startsWith(prefix)) return "";
  const slug = path.slice(prefix.length);
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

const noMapPhotos: Photo[] = [];

type InitialArchive = { content: import("./lib/galleryContent").GalleryContent; View: typeof import("./components/YearArchiveExperiment").default };

type InitialBalcony = NonNullable<Window["__balconyDocument"]> & { View: typeof import("./components/BalconyView").BalconyView; firstFrame?: { src: string; image: string } };

function App({ initialArchive, initialBalcony, initialMap, initialExplore, readingViews }: {
  initialExplore?: typeof import("./components/explore/Explore").default;
  initialArchive?: InitialArchive;
  initialBalcony?: InitialBalcony;
  readingViews?: { Journal?: typeof import("./components/Journal").Journal; StoryDetail?: typeof import("./components/StoryDetail").StoryDetail };
  initialMap?: { View: typeof import("./components/MapHubDemo").MapHubDemo; menuOpen: boolean };
}) {
  const JournalView = readingViews?.Journal ?? Journal;
  const StoryView = readingViews?.StoryDetail ?? StoryDetail;
  const MapPage = initialMap?.View ?? MapHubDemo;
  const BalconyPage = initialBalcony?.View ?? BalconyView;
  const [lightboxState, setLightboxState] = useState<{ photos: Photo[]; index: number; shareUrl?: string } | null>(null);
  const [journalContentReady, setJournalContentReady] = useState(false);
  const lightboxReturnPath = useRef<string | null>(null);
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname.replace(/\/$/, "") || "/");
  const pathname = currentPath;
  const Explore = pathname === "/light-clock" ? ClockReader : (initialExplore ?? LazyExplore);
  const pageKey = contentPageKey(pathname);
  const isBalconyPage = pageKey === "photobalcony";
  const isPhotographyPage = pageKey === "home";
  const searchParams = new URLSearchParams(window.location.search);
  // The lightbox temporarily replaces the URL with /photos/:slug.
  const [editionId] = useState(() => searchParams.get("set"));
  const explore = explorePage(pathname);
  const exhibitionRoute = pathname === "/exhibition";
  const isFieldReader = pathname === "/field-notes";
  const isGalleryFeature = Boolean(exhibitionRoute || pathname === "/exhibitions" || explore || isFieldReader);
  const archiveReader = explore?.id === "yearbook" || explore?.id === "light-clock";
  const showPreview = !isStudioPreview && searchParams.has("preview");
  const draftPageKey = window.parent !== window && !searchParams.has(featureDraftParam) && searchParams.get(pageDraftParameter) === "1" ? pageKey : undefined;
  const draft = usePageDraftPreview(draftPageKey);
  const draftPage = draft?.document;
  const adaptedDraft = useMemo(() => draft?.document && adaptPageContent(draft.document, photosForPlacement(draft.photos), { draft: true }), [draft]);
  const showPageContentPreview = usesPublishedPageContent(import.meta.env.VITE_PAGE_CONTENT_MODE, window.location.search);
  const studioPreview = useStudioPreview(showPageContentPreview);
  const { atlasSettings, atlasPending, exhibitionProgram: program, yearbookSettings: yearbook, archiveSettings, lightClockSettings: clock } =
    useGalleryFeatures(pathname, studioPreview);
  const exhibition = exhibitionRoute
    ? editionId ? program.editions.find(item => item.id === editionId) : program.editions[0]
    : undefined;
  const exhibitionIndex = pathname === "/exhibitions" || (exhibitionRoute && !exhibition);
  const isJournalPage = pathname === "/journal";
  const isAboutPage = pathname === "/about";
  const isMapPage = pathname === "/map";
  const isMapRoutePage = pathname === "/map/route";
  const isArchivePage = pathname === "/archive";
  const catalogPage = draftPageKey || studioPreview ? undefined
    : pathname === "/exhibitions" ? "exhibitions"
    : isArchivePage || archiveReader || exhibitionRoute ? "archive" : isMapPage || isMapRoutePage || isFieldReader ? "map" : undefined;
  const loadAbout = isAboutPage && !draftPageKey && !studioPreview;
  const loadJournal = (isJournalPage || pathname === "/photostory" || /^\/(photos|stories)\/[^/]+$/.test(pathname)) && !draftPageKey && !studioPreview;
  const { content, entryHero, publishedHeroPhoto, isPublishedHeroLoading, journalPages } = useGalleryContent({
    initialArchive: initialArchive?.content,
    useCacheInDevelopment: pathname === "/about" || isGalleryFeature,
    loadHome: isPhotographyPage && !draftPageKey && !studioPreview,
    loadJournal,
    catalogPage,
    loadAbout,
    studioPreview,
  });
  const { photos, photoMeta, photoStories, aboutData, homepageLayout, photobalconyLayout } = content;
  const mapPhotos = content.source === "static" && (content.isLoading || content.error) ? noMapPhotos : photos;
  // A verified trail can already show its chapters, GPX and navigation.
  // Regional and photo deep links need the current catalogue to resolve their location.
  const readerNeedsPhotos = searchParams.has("photo") || searchParams.has("area");
  const readerPhotosFailed = content.source === "static" && Boolean(content.error);
  const isLongGalleryPage = isPhotographyPage || isBalconyPage;
  const isStoryPage = pathname === "/photostory";
  const isFooterPreviewPage = pathname === "/footer-preview";
  const isExperimentsPage = pathname === "/experiments";
  const isJourneyExperimentPage = pathname === "/experiments/journey-map";
  const isLookButExperimentPage = pathname === "/experiments/look-but-no-stopping";
  const isLookButFvmExperimentPage = pathname === "/experiments/look-but-no-stopping-fvm";
  const isMetroExperimentPage = pathname === "/experiments/metro";
  const isReferenceArchivePage = pathname === "/experiments/reference-archive";
  const isPhotographyArchivePage = pathname === "/experiments/photography-archive";
  const isSashaKurmazPage = pathname === "/experiments/sasha-kurmaz";
  const isLocalArchivePreview = pathname === "/experiments/year-archive";
  const isYearArchivePage = isArchivePage || isLocalArchivePreview;
  const isAgarunAtlasPage = pathname === "/experiments/agarun-atlas";
  const isPhotoMapExperimentPage = pathname === "/experiments/photo-map";
  const isPhotoMapMapLibrePage = pathname === "/experiments/photo-map-maplibre";
  const isTrailRoutePage = pathname === "/experiments/trail-route";
  const isGpxTrailDemoPage = pathname === "/experiments/trail-route-gpx-demo";
  const photoRouteSlug = detailSlug(pathname, "/photos/");
  const storyRouteSlug = detailSlug(pathname, "/stories/");
  const isNotFoundPage = !isKnownPagePath(pathname) && !photoRouteSlug && !storyRouteSlug;
  const pageContentPreview = usePageContentPreview(
    showPageContentPreview,
    photos,
    studioPreview,
    catalogPage ? { documents: content.catalogPages, error: content.error }
      : loadAbout ? { documents: content.isLoading ? undefined : content.aboutPages, error: content.error }
      : loadJournal ? { documents: journalPages, error: content.error }
      : isBalconyPage && initialBalcony ? { documents: initialBalcony.pages.pages, storyCoverIds: initialBalcony.pages.storyCoverIds, independentCoverIds: initialBalcony.pages.independentCoverIds } : undefined,
  );
  const activePageContent = draftPageKey && draftPage !== null ? adaptedDraft : pageKey ? pageContentPreview.pages[pageKey] : undefined;
  const previewHome = draftPageKey === "home" && draftPage !== null ? adaptedDraft : pageContentPreview.pages.home;
  const controlledBalcony = activePageContent?.photobalconyLayout;
  const balconyLayout = useMemo(() => controlledBalcony ? {
    ...photobalconyLayout,
    ...controlledBalcony,
    heroPhoto: controlledBalcony.heroPhoto ?? photobalconyLayout?.heroPhoto,
  } : photobalconyLayout, [controlledBalcony, photobalconyLayout]);
  const homeSubtitle = previewHome?.subtitle || content.heroSubtitle;
  const siteTitle = content.siteTitle || "Queenstown.top";
  const isPhotographyLoading = draftPageKey ? draftPage === undefined : content.isLoading || pageContentPreview.isLoading;
  const documentEntry = isPhotographyPage && !draftPageKey && !studioPreview ? window.__photographyEntry : undefined;
  const publishedGallery = isPhotographyPage && !draftPageKey && (isPhotographyLoading || content.error)
    ? pageContentPreview.publishedHomeGallery ?? documentEntry?.sections
    : undefined;
  const isPhotographyGalleryLoading = isPhotographyLoading && !publishedGallery;
  const heroPhoto = useMemo(() => {
    if (content.isLoading && content.source === "static" && !previewHome?.heroPhoto) {
      return content.heroPhoto;
    }

    return previewHome?.heroPhoto
      ?? content.heroPhoto
      ?? photos.find((photo) => photo.filename === "DSC_0638.JPG")
      ?? photos.find((photo) => photo.isHero)
      ?? photos.find((photo) => photo.filename === "DSC_0257.JPG")
      ?? photos[0];
  }, [content.heroPhoto, content.isLoading, content.source, photos, previewHome?.heroPhoto]);

  const useSiteSettingsHero = pageContentPreview.publishedHomeHero === null;
  const earlyPhotographyHero = isPhotographyPage && !draftPageKey
    ? pageContentPreview.isLoading ? entryHero : useSiteSettingsHero ? publishedHeroPhoto : pageContentPreview.publishedHomeHero
    : undefined;
  const isPhotographyHeroLoading = !earlyPhotographyHero && (
    isPhotographyLoading || (isPhotographyPage && useSiteSettingsHero && isPublishedHeroLoading)
  );
  const photographyHero = earlyPhotographyHero ?? (isPhotographyHeroLoading ? documentEntry?.hero : heroPhoto);

  const localCover = documentEntry?.mirror;
  const desktopCover = documentEntry?.desktopMirror;
  const [failedCover, setFailedCover] = useState<string>();
  const coverAsset = photographyHero?.src.split("?")[0];
  const useCoverMirror = Boolean(coverAsset && localCover?.src === coverAsset && failedCover !== coverAsset);
  // WebKit can start fetching the detached img before React inserts it into
  // picture. Match the document's chosen mirror until it reports an error.
  const desktopMedia = "(min-width: 960px)";
  const coverCandidates = useCoverMirror && localCover
    ? (desktopCover?.src === localCover.src && window.matchMedia(desktopMedia).matches ? desktopCover : localCover).srcset
    : undefined;

  const activePhotoIndex = useMemo(() => {
    if (!photoRouteSlug) return -1;
    return photoRouteIndex(photos, photoRouteSlug, window.history.state?.galleryLightbox?.selectedId);
  }, [photoRouteSlug, photos]);

  const activePhoto = photos[activePhotoIndex];

  const activeStory = useMemo(() => storyRouteSlug ? findPublishedStory(photos, photoStories, storyRouteSlug) : undefined,
    [photoStories, photos, storyRouteSlug]);

  // A reload inside a grouped viewer should keep its original filmstrip.
  const routeLightbox = useMemo(() => {
    if (activePhotoIndex < 0) return null;
    const entry = window.history.state?.galleryLightbox;
    return entry ? lightboxFromHistory(photos, photoRouteSlug, entry) : { photos, index: activePhotoIndex };
  }, [activePhotoIndex, photoRouteSlug, photos]);
  const activeLightbox = lightboxState ?? routeLightbox;
  const viewedPhotoId = activeLightbox?.photos[activeLightbox.index]?.id;
  const [restoredPhotoId, setRestoredPhotoId] = useState<string>();

  const catalogContent = catalogPage && content.source === "cms" ? content : undefined;
  const ArchiveView = catalogContent ? initialArchive?.View ?? YearArchiveExperiment : ArchiveSnapshot;
  const storyCoverIds = catalogContent?.storyCoverIds ?? (content.isLoading || content.error ? pageContentPreview.storyCoverIds : undefined);
  const catalogDetail = useCatalogPhotoDetail(catalogContent, activeLightbox?.photos[activeLightbox.index]?.id);

  const setBrowserPath = (path: string, mode: "push" | "replace" = "push") => {
    if (window.location.pathname === path) {
      setCurrentPath(path.replace(/\/$/, "") || "/");
      return;
    }

    window.history[mode === "push" ? "pushState" : "replaceState"]({}, "", path);
    setCurrentPath(path.replace(/\/$/, "") || "/");
  };

  useEffect(() => {
    if (!photoRouteSlug || !activePhoto) return;

    const canonicalPath = photoPath(activePhoto);
    if (pathname !== canonicalPath) {
      setBrowserPath(canonicalPath, "replace");
    }
  }, [activePhoto, photoRouteSlug, pathname]);

  const openModulePhoto = (photo: Photo, lightboxPhotos: Photo[]) => {
    const lightboxIndex = lightboxPhotos.findIndex((item) => item.id === photo.id);
    if (lightboxIndex < 0) return;

    lightboxReturnPath.current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    setLightboxState({ photos: lightboxPhotos, index: lightboxIndex });
    if (!draftPageKey) {
      const galleryLightbox: GalleryHistory = { returnPath: lightboxReturnPath.current, photoIds: lightboxPhotos.map((item) => item.id), selectedId: photo.id };
      window.history.pushState({ galleryLightbox }, "", photoPath(photo));
    }
  };

  const openPhoto = (index: number, lightboxPhotos = photos) => {
    const photo = photos[index];
    if (photo) openModulePhoto(photo, lightboxPhotos);
  };

  const navigatePhoto = (index: number) => {
    if (!activeLightbox) return;
    const photo = activeLightbox.photos[index];
    if (!photo) return;

    setLightboxState({ photos: activeLightbox.photos, index });
    if (!draftPageKey) {
      const state = window.history.state;
      const next = state?.galleryLightbox ? { ...state, galleryLightbox: { ...state.galleryLightbox, selectedId: photo.id } } : state;
      window.history.replaceState(next, "", photoPath(photo));
    }
  };

  const closePhoto = () => {
    const browserPath = window.location.pathname.replace(/\/$/, "") || "/";
    // Clear the viewer on popstate, when the map can save the last viewed
    // photograph to its own history entry again.
    if (browserPath.startsWith("/photos/") && window.history.state?.galleryLightbox) {
      window.history.back();
      return;
    }
    setLightboxState(null);
    if (browserPath.startsWith("/photos/")) {
      // A related-photo link can be followed before React attaches its click
      // handler. The native document navigation has a referrer but no SPA state.
      const referrer = photoRouteSlug ? referringStoryUrl() : undefined;
      if (referrer) {
        if (!navigator.onLine) {
          window.history.replaceState({}, "", referrer.href);
          setCurrentPath(referrer.pathname.replace(/\/$/, ""));
        } else if (window.history.length > 1) window.history.back();
        else window.location.replace(referrer.href);
        return;
      }
      const rememberedPath = lightboxReturnPath.current;
      const returnPath = rememberedPath && !rememberedPath.startsWith("/photos/")
        ? rememberedPath
        : currentPath.startsWith("/photos/")
          ? "/"
          : currentPath;
      const returnUrl = returnPath || "/";
      window.history.replaceState({}, "", returnUrl);
      setCurrentPath(new URL(returnUrl, window.location.origin).pathname.replace(/\/$/, "") || "/");
    }
    lightboxReturnPath.current = null;
  };

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const nextPath = window.location.pathname.replace(/\/$/, "") || "/";
      const entry = event.state?.galleryLightbox as GalleryHistory | undefined;
      if (!nextPath.startsWith("/photos/")) {
        // After a viewer reload its parent page mounts for the first time
        // on Back, so it did not receive the earlier photo changes.
        if (photoRouteSlug && (nextPath === "/map" || nextPath === "/field-notes")) {
          setRestoredPhotoId(viewedPhotoId);
        }
        setCurrentPath(nextPath);
        setLightboxState(null);
        lightboxReturnPath.current = null;
      } else {
        const slug = detailSlug(nextPath, "/photos/");
        const lightbox = lightboxFromHistory(photos, slug, entry);
        setCurrentPath(entry && lightbox ? new URL(entry.returnPath, window.location.origin).pathname.replace(/\/$/, "") || "/" : nextPath);
        setLightboxState(lightbox);
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [photos, photoRouteSlug, viewedPhotoId]);

  const displayedPhoto = lightboxState?.shareUrl ? activePhoto : activeLightbox?.photos[activeLightbox.index] ?? activePhoto;
  useEffect(() => {
    const title = displayedPhoto?.title ?? activeStory?.story.title ?? exhibition?.title ?? (explore?.id === "yearbook" ? yearbook.title : explore ? clock.title : undefined) ??
      (exhibitionIndex ? program.title : isAboutPage ? "About" : isJournalPage ? "Stories" : isBalconyPage ? balconyLayout?.title : isPhotographyPage ? previewHome?.title : undefined);
    const description =
      (displayedPhoto ? displayedPhoto.caption || displayedPhoto.altText || displayedPhoto.title : activeStory?.story.excerpt) ??
      exhibition?.introduction ?? (explore?.id === "light-clock" ? clock.caption : explore?.description) ?? (isPhotographyPage && homeSubtitle ? homeSubtitle
        : isBalconyPage && balconyLayout?.subtitle ? balconyLayout.subtitle
        : isYearArchivePage ? "Browse the Queenstown.top photo archive by capture year and month." : DEFAULT_DESCRIPTION);
    const image = displayedPhoto?.src ?? activeStory?.photo.src ?? exhibition?.cover ?? (explore?.id === "light-clock" ? clock.cover : undefined) ?? (isBalconyPage ? balconyLayout?.heroPhoto?.src : undefined) ?? heroPhoto?.src;

    const pageTitle = title
      ? `${title} | ${siteTitle}`
      : isPhotographyPage
        ? "Photography | Queenstown.top"
        : isMapPage
          ? "Map | Queenstown.top"
        : isFieldReader
          ? "路线故事与拍摄地点 | Queenstown.top"
        : isMapRoutePage
          ? "Route story | Queenstown.top"
        : isNotFoundPage
          ? "Page not found | Queenstown.top"
        : isJourneyExperimentPage
          ? "Journey map experiment | Queenstown.top"
          : isLookButExperimentPage
            ? "Look but no stopping experiment | Queenstown.top"
          : isLookButFvmExperimentPage
            ? "Look but no stopping / FreeVectorMaps study | Queenstown.top"
          : isMetroExperimentPage
            ? "Archive in motion experiment | Queenstown.top"
            : isReferenceArchivePage
              ? "Reference archive experiment | Queenstown.top"
            : isPhotographyArchivePage
              ? "Photography archive study | Queenstown.top"
            : isSashaKurmazPage
              ? "Sasha Kurmaz index study | Queenstown.top"
            : isYearArchivePage
              ? "Photo archive | Queenstown.top"
            : isAgarunAtlasPage
              ? "Atlas archive experiment | Queenstown.top"
            : isPhotoMapExperimentPage
              ? "Photo map experiment | Queenstown.top"
            : isPhotoMapMapLibrePage
              ? "Photo map / MapLibre experiment | Queenstown.top"
            : isTrailRoutePage
              ? "Trail route experiment | Queenstown.top"
            : isGpxTrailDemoPage
              ? "GPX trail route demo | Queenstown.top"
            : isExperimentsPage
              ? "Interaction lab | Queenstown.top"
              : SITE_TITLE;
    document.title = pageTitle;
    const shareUrl = new URL(displayedPhoto ? photoPath(displayedPhoto) : exhibition ? exhibitionHref(exhibition) : pathname, window.location.origin).href;
    setMeta("og:url", shareUrl, "property");
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) canonical.href = shareUrl;
    setMeta("description", description);
    setMeta("og:title", pageTitle, "property");
    setMeta("og:description", description, "property");
    if (image) setMeta("og:image", image, "property");
  }, [
    displayedPhoto,
    exhibitionIndex,
    program.title,
    yearbook.title,
    clock,
    exhibition,
    explore,
    isAboutPage,
    activeStory,
    balconyLayout,
    heroPhoto,
    homeSubtitle,
    isBalconyPage,
    previewHome?.title,
    siteTitle,
    isAgarunAtlasPage,
    isExperimentsPage,
    isJournalPage,
    isJourneyExperimentPage,
    isMapPage,
    isFieldReader,
    isMapRoutePage,
    isNotFoundPage,
    isLookButExperimentPage,
    isLookButFvmExperimentPage,
    isMetroExperimentPage,
    isPhotoMapExperimentPage,
    isPhotoMapMapLibrePage,
    isPhotographyPage,
    isReferenceArchivePage,
    isPhotographyArchivePage,
    isSashaKurmazPage,
    isYearArchivePage,
    isTrailRoutePage,
    isGpxTrailDemoPage,
    pathname,
  ]);

  const homeSections = publishedGallery ?? previewHome?.sections;
  const supplementalModules = pageKey && pageKey !== "home" && activePageContent?.sections
    ? <PageSections sections={activePageContent.sections} onOpen={openModulePhoto} />
    : null;

  const balconyEntry = (
    <div className="balcony-hero balcony-entry" role="status" aria-label="Loading Balcony View">
      <span aria-hidden="true">{activePageContent?.title || "Balcony View"}</span>
    </div>
  );
  const archiveEntry = <div className="chronicle-loading" role="status" aria-label="Loading photo archive" />;
  // Keep the first view in place through the first Suspense commit.
  const routePending = <RoutePending />;
  const entry = isBalconyPage ? balconyEntry : isArchivePage ? archiveEntry : routePending;

  return (
    <AtlasContext.Provider value={atlasSettings}>
    <ExhibitionContext.Provider value={program}>
      {(showPreview || isStudioPreview) && (
        <Suspense fallback={null}>
          <VisualEditingBridge enabled />
        </Suspense>
      )}
      <Header
        initialMenuOpen={initialMap?.menuOpen}
        currentSection={pageKey ?? (explore?.id === "yearbook" ? "archive" : exhibition || exhibitionIndex || explore?.id === "light-clock" ? "exhibition" : isMapRoutePage || isFieldReader ? "map" : storyRouteSlug ? "journal" : photoRouteSlug ? "home" : undefined)}
        pageTitle={isAboutPage ? "About" : isJournalPage ? "Stories" : isYearArchivePage ? <>Photo <em>archive</em></> : undefined}
        pageTitleClassName={isAboutPage || isJournalPage ? "site-header-page-title" : undefined}
        scrollWithPage={isGalleryFeature || isJournalPage || isArchivePage || isMapPage ? "always" : isLongGalleryPage ? "mobile" : undefined}
      />

      {showPreview && !isGalleryFeature && !isMapPage && !isAboutPage && !isStudioPreview && <CmsSourceBadge content={content} />}

      <main data-content-error={content.error || pageContentPreview.error ? "" : undefined}
        className={explore ? "explore-main" : exhibition || exhibitionIndex ? "exhibition-main" : isJournalPage ? "journal-main" : isMapPage || isFieldReader ? "atlas-main" : isPhotographyPage && isPhotographyGalleryLoading ? "photography-loading" : undefined}>
        {draftPageKey && draftPage === undefined && <p className="page-draft-status" role="status">正在连接 Studio 草稿预览…</p>}
        {draftPageKey && draftPage === null && <p className="page-draft-status" role="status">尚未保存页面草稿。下方显示当前页面。</p>}
        {draftPageKey && !!adaptedDraft?.warnings.length && (
          <ul className="page-draft-status" aria-label="草稿内容提示">{adaptedDraft.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        )}
        {activePageContent?.modulesPosition === "before" && supplementalModules}
        <Suspense fallback={entry}>
          {studioPreview && !studioPreview.documents ? (
            <p className="site-route-loading" role={studioPreview.error ? "alert" : "status"}>
              {studioPreview.error ?? "正在读取 CMS 预览…"}
            </p>
          ) : activeStory ? (
            <StoryView photo={activeStory.photo} story={activeStory.story} onOpen={openModulePhoto} />
          ) : photoRouteSlug && activePhoto ? (
            <section className="page-title-band" id="top" aria-labelledby="page-title">
              <h1 id="page-title">{activePhoto.title}</h1>
            </section>
          ) : (photoRouteSlug || storyRouteSlug) && content.isLoading ? (
            routePending
          ) : (photoRouteSlug || storyRouteSlug) && content.error ? (
            <p className="site-route-loading" role="alert">暂时无法获取内容。<a href={window.location.href}>重新加载</a></p>
          ) : photoRouteSlug || storyRouteSlug ? (
            <section className="detail-page detail-empty" aria-labelledby="detail-empty-title">
              <p className="detail-kicker">Not Found</p>
              <h1 id="detail-empty-title">This entry is not available.</h1>
              <a className="detail-related-link" href="/">
                <span>Back to Queenstown.top</span>
                <small>Return to the photography archive</small>
              </a>
            </section>
          ) : explore ? (
            <Explore yearbook={yearbook} clock={clock} room={explore.id} content={content} onOpen={openModulePhoto} viewerOpen={Boolean(activeLightbox)} />
          ) : exhibitionIndex ? (
            <Exhibitions program={program} clock={clock} />
          ) : exhibition ? (
            <Exhibition key={exhibition.id + ":" + exhibition.sound} program={program} edition={exhibition}
              photos={catalogContent?.archive?.index.frames ?? (content.source === "cms" ? photos : undefined)} onOpen={openModulePhoto} lightboxOpen={Boolean(activeLightbox)} />
          ) : isBalconyPage ? (
            !draftPageKey && !controlledBalcony?.heroPhoto && (content.isLoading || pageContentPreview.isLoading) ? (
              balconyEntry
            ) : <BalconyPage
              firstFrame={initialBalcony?.firstFrame}
              coverMirror={initialBalcony?.mirror}
              galleryMirrors={initialBalcony?.galleryMirrors}
              storyCoverIds={storyCoverIds}
              photos={photos}
              layout={balconyLayout}
              photoMeta={photoMeta}
              photoStories={photoStories}
            />
          ) : isStoryPage ? (
            <PhotoStory photos={photos} photoMeta={photoMeta} photoStories={photoStories} aboutData={aboutData} />
          ) : isAboutPage ? (
            <About aboutData={aboutData} photos={photos} onOpen={(photo) => {
              setLightboxState({ photos: [photo], index: 0, shareUrl: new URL(photoPath(photo), window.location.origin).href });
            }} />
          ) : isJournalPage ? (
            <JournalView photos={photos} photoStories={photoStories}
              loading={content.isLoading && content.source !== "cms"}
              failed={Boolean(content.error) && content.source !== "cms"}
              onContentReady={setJournalContentReady} />
          ) : isFieldReader ? (
            readerNeedsPhotos && readerPhotosFailed
              ? <p className="site-route-loading" role="alert">照片加载失败。<a href={window.location.href}>重新加载</a></p>
              : atlasPending || (readerNeedsPhotos && content.source === "static" && content.isLoading) ? routePending
              : <FieldReader photos={mapPhotos} photosFailed={readerPhotosFailed} onOpen={openPhoto} storyCoverIds={storyCoverIds}
                viewedPhotoId={viewedPhotoId} restoredPhotoId={restoredPhotoId} />
          ) : isMapPage ? (
            <MapPage photos={mapPhotos} onOpen={openPhoto} atlasPending={atlasPending} viewedPhotoId={viewedPhotoId} restoredPhotoId={restoredPhotoId}
              publishedDataStatus={content.source === "static" && (content.isLoading || content.error)
                ? (content.isLoading ? "loading" : "error") : undefined}
            />
          ) : isExperimentsPage ? (
            <ExperimentIndex />
          ) : isJourneyExperimentPage ? (
            <JourneyMapExperiment photos={photos} onOpen={openPhoto} />
          ) : isLookButExperimentPage ? (
            <LookButNoStoppingExperiment photos={photos} onOpen={openPhoto} />
          ) : isLookButFvmExperimentPage ? (
            <LookButNoStoppingExperiment
              photos={photos}
              onOpen={openPhoto}
              mapSrc="/lookbut-map-fvm.svg"
              mapCredit={{ label: "Map by FreeVectorMaps.com", href: "https://freevectormaps.com/hong-kong/HK-EPS-02-0003" }}
            />
          ) : isMetroExperimentPage ? (
            <MetroExperiment photos={photos} onOpen={openPhoto} />
          ) : isReferenceArchivePage ? (
            <ReferenceArchiveExperiment photos={photos} photoStories={photoStories} onOpen={openPhoto} />
          ) : isPhotographyArchivePage ? (
            <PhotographyArchiveExperiment photos={photos} photoStories={photoStories} onOpen={openPhoto} />
          ) : isSashaKurmazPage ? (
            <SashaKurmazExperiment photos={photos} onOpen={openPhoto} />
          ) : isYearArchivePage ? (
            <Suspense fallback={archiveEntry}>
              {catalogPage === "archive" && (content.isLoading || content.error) ? (
                <div className="chronicle-loading">
                  {content.isLoading ? <span className="sr-only" role="status">Loading photo archive…</span> :
                    <span role="alert">The photo archive could not be loaded. <a href={window.location.href}>Reload archive</a></span>}
                  <div className="chronicle-collection chronicle-measure" aria-hidden="true">
                    <div className="chronicle-year"><div /><div className="chronicle-grid" id="archive-loading-track" /></div>
                  </div>
                </div>
              ) : <ArchiveView
                settings={archiveSettings}
                catalog={catalogContent}
                includeLocal={isLocalArchivePreview}
                justifyRows={isArchivePage}
                cmsPhotos={content.source === "cms" ? photos : undefined}
                photoMeta={photoMeta}
                photoStories={photoStories}
                showBackToTop={isArchivePage}
              />}
            </Suspense>
          ) : isAgarunAtlasPage ? (
            <AgarunAtlasExperiment photos={photos} onOpen={openPhoto} />
          ) : isPhotoMapExperimentPage ? (
            <PhotoMapExperiment photos={photos} onOpen={openPhoto} />
          ) : isPhotoMapMapLibrePage ? (
            <PhotoMapMapLibreExperiment photos={photos} onOpen={openPhoto} />
          ) : isMapRoutePage || isTrailRoutePage ? (
            <TrailRouteExperiment photos={isMapRoutePage ? mapPhotos : photos} onOpen={openPhoto} publicStory={isMapRoutePage} />
          ) : isGpxTrailDemoPage ? (
            <GpxTrailDemoExperiment photos={photos} onOpen={openPhoto} />
          ) : isFooterPreviewPage ? (
            <section className="footer-preview-stage" aria-labelledby="footer-preview-title">
              <p className="footer-preview-kicker">Design study</p>
              <h1 id="footer-preview-title">Footer Background</h1>
            </section>
          ) : isNotFoundPage ? (
            <section className="detail-page detail-empty" aria-labelledby="not-found-title">
              <p className="detail-kicker">404</p>
              <h1 id="not-found-title">This page is not here.</h1>
              <p>Check the address, or head back to the photography archive.</p>
              <a className="detail-related-link" href="/">
                <span>Back to Queenstown.top</span>
                <small>Return to the photography archive</small>
              </a>
            </section>
          ) : (
            <>
              <section className="page-title-band" id="top" aria-labelledby="page-title">
                <h1 id="page-title">{previewHome?.title || (pageContentPreview.isLoading && documentEntry?.pageTitle) || "Photography"}</h1>
                {homeSubtitle && <p className="page-title-subtitle">{homeSubtitle}</p>}
              </section>

              <section className="hero" aria-label="Featured photograph" aria-busy={isPhotographyHeroLoading}>
                {photographyHero ? (
                  <picture>
                    {useCoverMirror && desktopCover && desktopCover.src === coverAsset && (
                      <source type="image/jpeg" media={desktopMedia} srcSet={desktopCover.srcset} sizes={homeHeroImage.sizes} />
                    )}
                    {useCoverMirror && localCover && (
                      <source type="image/webp" srcSet={localCover.srcset} sizes={homeHeroImage.sizes} />
                    )}
                    <img
                      className="hero-image"
                      data-entry-cover={coverAsset && documentEntry?.hero?.src === coverAsset ? "" : undefined}
                      onError={useCoverMirror ? () => setFailedCover(coverAsset) : undefined}
                      src={sizedImageUrl(photographyHero.src, homeHeroImage.fallbackWidth, homeHeroImage.quality)}
                      srcSet={coverCandidates ?? imageSrcSet(photographyHero.src, homeHeroImage.widths, homeHeroImage.quality)}
                      sizes={homeHeroImage.sizes}
                      width={photographyHero.width}
                      height={photographyHero.height}
                      alt=""
                      aria-hidden="true"
                      loading="eager"
                      fetchPriority="high"
                      decoding="async"
                    />
                  </picture>
                ) : isPhotographyHeroLoading ? <div className="hero-image hero-placeholder" aria-hidden="true" /> : null}
              </section>

              {showPreview && (
                <a className="story-test-cta" href="/photostory" aria-label="Open photo notes and stories">
                  <span className="story-test-cta-tag">Photo Notes</span>
                  <span className="story-test-cta-text">
                    Read locations, camera settings, and field notes behind selected photographs.
                  </span>
                  <span className="story-test-cta-arrow" aria-hidden="true">-&gt;</span>
                </a>
              )}

              <HomepagePhotoLoading.Provider value={documentEntry?.sections ? "interactive" : undefined}>
              <ScheduleVisiblePhotos value><GalleryThumbnailsPaused value={Boolean(activeLightbox)}>
                {isPhotographyGalleryLoading ? (
                  <p className="sr-only" role="status">Loading photographs…</p>
                ) : homeSections ? (
                  <PageSections sections={homeSections} onOpen={openModulePhoto} home />
                ) : (
                  <GallerySections photos={photos} homepageLayout={homepageLayout} onOpen={openModulePhoto} />
                )}
              </GalleryThumbnailsPaused></ScheduleVisiblePhotos>
              </HomepagePhotoLoading.Provider>
            </>
          )}
        </Suspense>
        {activePageContent?.modulesPosition !== "before" && supplementalModules}
      </main>

      <Footer
        aboutData={aboutData}
        showPreview={showPreview}
        variant="photo"
        deferPhoto
        photoPreloadDistance={isPhotographyPage ? (isPhotographyGalleryLoading ? null : 1500)
          : isJournalPage ? (journalContentReady ? 1000 : null)
          : isGalleryFeature ? (content.isLoading ? null : 0)
          : (photoRouteSlug && activePhoto) ? null : isYearArchivePage || isMapPage ? 0 : content.isLoading ? null : 450}
        backToTop={isJournalPage ? "floating" : isArchivePage ? "hidden" : "footer"}
      />

      {activeLightbox && (
        <AdvancedPhotoLightbox
          immersive={archiveReader || Boolean(exhibition)}
          archiveYear={explore?.id === "yearbook" ? activeLightbox.photos[activeLightbox.index]?.capturedAt?.slice(0, 4) : undefined}
          usePilotImages={!galleryImageCdnEnabled && (isPhotographyPage || Boolean(photoRouteSlug)) && !draftPageKey && !studioPreview}
          photos={activeLightbox.photos}
          index={activeLightbox.index}
          onClose={closePhoto}
          onNavigate={navigatePhoto}
          photoMeta={catalogDetail.detail?.photoMeta ?? photoMeta}
          photoStories={catalogDetail.detail?.photoStories ?? photoStories}
          storyCoverIds={storyCoverIds}
          retryDetails={catalogDetail.retry}
          shareUrl={lightboxState?.shareUrl}
        />
      )}
    </ExhibitionContext.Provider>
    </AtlasContext.Provider>
  );
}

export default App;
