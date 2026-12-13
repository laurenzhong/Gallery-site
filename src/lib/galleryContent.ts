import { useEffect, useMemo, useState } from "react";
import { initialHeroPhoto as staticHeroPhoto, photos as staticPhotos, type Photo } from "../data/photos";
import {
  aboutData as staticAboutData,
  photoMeta as staticPhotoMeta,
  photoStories as staticPhotoStories,
  type AboutData,
  type PhotoMeta,
  type PhotoStory,
} from "../data/stories";
import {
  aboutContentCacheKey,
  cmsAboutQuery,
  cmsAboutPhotosQuery,
  cmsExhibitionsQuery,
  cmsHomeEntryQuery,
  cmsHomeStoriesQuery,
  type HomeEntry,
  cmsHomepageLayoutQuery,
  cmsJournalQuery,
  cmsCatalogQuery,
  type CatalogPage,
  cmsPhotobalconyLayoutQuery,
  cmsPhotosQuery,
  cmsSiteSettingsQuery,
  cmsStoriesQuery,
  type CmsHomepageLayout,
  type CmsPageContent,
  type CmsPlacementSnapshot,
  type CmsPhotobalconyLayout,
  type CmsPhoto,
  type CmsSiteSettings,
  type CmsStory,
  type PortableTextBlock,
} from "./cmsQueries";
import { photoIndex, photoRecordsById } from "./routes";
import { compareStories, storyIsPlaced } from "./storyVisibility";
import type { prepareArchive } from "./yearArchive";
import { normalizeCaptureTime } from "./captureTime";
import { galleryDisplayQuery } from "./imageUrl";
import type { HomepageLayout } from "./homepageLayout";
import { adaptPublishedPages, resolveCmsPlacements, galleryPhotoLimit, pagePhotoPlacements, sectionPhotoReferences } from "./pageContentAdapter";
import { usesPublishedPageContent } from "./pageContentPages";
import type { PhotobalconyLayout } from "./photobalconyLayout";
import { fetchCms, fetchPreloadedCms, fetchPublishedPageContent, isSanityConfigured } from "./sanity";
import { isStudioPreview, type StudioPreview } from "./studioPreview";

export type GalleryContent = {
  photos: Photo[];
  photoMeta: Record<string, PhotoMeta>;
  photoStories: Record<string, PhotoStory[]>;
  aboutData: AboutData;
  aboutPages?: CmsPageContent[];
  archive?: ReturnType<typeof prepareArchive>;
  catalogPages?: CmsPageContent[];
  storyCoverIds?: string[];
  catalogPlacements?: ReturnType<typeof pagePhotoPlacements>;
  siteTitle?: string;
  heroSubtitle?: string;
  heroPhoto?: Photo;
  homepageLayout?: HomepageLayout;
  photobalconyLayout?: PhotobalconyLayout;
  source: "static" | "cms";
  isLoading: boolean;
  error?: string;
};

const staticPhoto = photoIndex(staticPhotos);

const staticContent: GalleryContent = {
  photos: staticPhotos,
  photoMeta: photoRecordsById(staticPhotos, staticPhotoMeta),
  photoStories: photoRecordsById(staticPhotos, staticPhotoStories),
  aboutData: staticAboutData,
  heroPhoto: staticHeroPhoto,
  source: "static",
  isLoading: false,
};

// The previous page-layout rollout stored a different content shape under v4.
// Never reuse those entries after restoring the native gallery renderer.
const CMS_CONTENT_CACHE_KEY = "queenstown.cmsContent.v12";
const CMS_HOME_CACHE_KEY = "queenstown.cmsHome.v2";
const CMS_JOURNAL_CACHE_KEY = "queenstown.cmsJournal.v2";
const ABOUT_DATA_CACHE_VERSION = 1;
const LEGACY_CMS_CONTENT_CACHE_KEYS = [
  "queenstown.cmsContent.v11",
  "queenstown.cmsHome.v1",
  "queenstown.cmsJournal.v1",
  "queenstown.cmsAbout.v1",
  "queenstown.cmsContent.v10",
  "queenstown.cmsContent.v9",
  "queenstown.cmsContent.v8",
  "queenstown.cmsContent.v7",
  "queenstown.cmsContent.v6",
  "queenstown.cmsContent.v5",
  "queenstown.cmsContent.v4",
];

function shouldUseRemoteImages() {
  return (
    import.meta.env.PROD ||
    isStudioPreview ||
    import.meta.env.VITE_SANITY_REMOTE_ONLY === "true" ||
    (typeof window !== "undefined" && (() => {
      return usesPublishedPageContent(import.meta.env.VITE_PAGE_CONTENT_MODE, window.location.search);
    })())
  );
}

function blockToText(block: PortableTextBlock) {
  return block.children?.map((child) => child.text ?? "").join("") ?? "";
}

function blocksToLines(blocks: PortableTextBlock[] | undefined) {
  return blocks?.map(blockToText).filter(Boolean) ?? [];
}

function coordinatesFromLocation(value: string | undefined) {
  const match = value?.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return undefined;

  // Accept both common notations: latitude,longitude and longitude,latitude.
  // Values above 90 degrees can only be longitudes, so this also repairs old
  // CMS records that were entered in the reverse order.
  if (Math.abs(first) <= 90 && Math.abs(second) <= 180) {
    return { latitude: first, longitude: second };
  }
  if (Math.abs(second) <= 90 && Math.abs(first) <= 180) {
    return { latitude: second, longitude: first };
  }
  return undefined;
}

function hasMeta(photo: CmsPhoto) {
  return Boolean(
    photo.date ||
      photo.location ||
      photo.camera ||
      photo.lens ||
      photo.aperture ||
      photo.shutter ||
      typeof photo.iso === "number" ||
      photo.focalLength,
  );
}

// Static files are a local migration fallback. A new image with the same
// filename must never inherit another asset's pixels or GPS coordinates.
function matchingStaticPhoto(photo?: { id?: string; legacyId?: string; filename?: string; src?: string }) {
  if (!photo?.filename) return;
  const candidate = (photo.legacyId && staticPhoto(photo.legacyId)) || staticPhoto(photo.filename);
  if (!candidate || candidate.filename !== photo.filename) return;
  if (photo.src && (!candidate.hash || !photo.src.includes("/" + candidate.hash + "-"))) return;
  return candidate;
}

export function toPhoto(photo: CmsPhoto): Photo | null {
  const staticMatch = matchingStaticPhoto(photo);
  const src = resolvePhotoSrc(photo.src, photo.legacyPublicPath, staticMatch);
  if (!src || !photo.title || !photo.filename) {
    return null;
  }

  const capturedAt = normalizeCaptureTime(photo.assetDate) ?? (photo.liveVideoUrl && photo.date ? photo.date + "T00:00:00" : undefined);
  const staticLatitude = staticMatch?.latitude;
  const staticLongitude = staticMatch?.longitude;
  const visibility = photo.geo?.visibility ?? "exact";
  const latitude = photo.geo?.latitude;
  const longitude = photo.geo?.longitude;
  const geoCoordinates = typeof latitude === "number" && Math.abs(latitude) <= 90 && typeof longitude === "number" && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : undefined;
  const manualCoordinates = coordinatesFromLocation(photo.location);
  // A CMS value always wins. If it is a named place rather than coordinates,
  // leave the photo unlocated instead of silently replacing the editor's value
  // with an older static EXIF coordinate.
  const rawCoordinates = geoCoordinates ?? manualCoordinates ?? (visibility === "exact" && !photo.location?.trim() && Number.isFinite(staticLatitude) && Number.isFinite(staticLongitude)
    ? { latitude: staticLatitude as number, longitude: staticLongitude as number }
    : undefined);
  const coordinates = visibility === "private" || !rawCoordinates
    ? undefined
    : visibility === "approximate"
      ? { latitude: Number(rawCoordinates.latitude.toFixed(2)), longitude: Number(rawCoordinates.longitude.toFixed(2)) }
      : rawCoordinates;
  return {
    id: photo.id,
    ...(photo.legacyId ? { legacyId: photo.legacyId } : {}),
    src,
    liveVideoUrl: photo.liveVideoUrl ?? undefined,
    hash: photo.archiveHash ?? photo.src?.match(/\/([a-f0-9]{40})-\d+x\d+\./)?.[1],
    ...(photo.archiveColours ? {
      archiveColours: photo.archiveColours,
      focal: photo.focalLength,
    } : {}),
    ...(capturedAt ? { capturedAt } : {}),
    title: photo.title,
    slug: photo.slug,
    category: photo.category ?? "未分类",
    categoryId: photo.categoryId ?? undefined,
    altText: photo.altText ?? undefined,
    caption: photo.caption ?? undefined,
    credit: photo.credit ?? undefined,
    filename: photo.filename,
    width: photo.width || 1,
    height: photo.height || 1,
    ...(!shouldUseRemoteImages() && staticMatch?.mapSrc ? { mapSrc: staticMatch.mapSrc } : {}),
    ...coordinates,
    place: visibility !== "private" ? photo.place?.title : undefined,
    spot: visibility === "exact" ? photo.spot : undefined,
    ...(!shouldUseRemoteImages() && staticMatch?.previewSrc ? { previewSrc: staticMatch.previewSrc } : {}),
    coordinateVisibility: visibility,
    ...(coordinates ? { coordinateSource: photo.geo?.source ?? (manualCoordinates ? "manual" : "exif") } : {}),
    isHero: photo.isHero,
  };
}

const IMAGE_CDN_PARAMS = galleryDisplayQuery;

function resolvePhotoSrc(
  sanityUrl: string | undefined,
  legacyPublicPath: string | undefined,
  localPhoto?: Photo,
): string | undefined {
  if (!shouldUseRemoteImages() && import.meta.env.DEV) {
    if (localPhoto) {
      return localPhoto.src;
    }

    // A CMS record with no asset and no matching local file cannot produce a
    // usable image in the local app. Skip it instead of rendering a dead path.
    if (!sanityUrl) {
      return undefined;
    }
  }
  if (sanityUrl) {
    return `${sanityUrl}${IMAGE_CDN_PARAMS}`;
  }
  return legacyPublicPath;
}

function toPhotoMeta(photos: CmsPhoto[]) {
  return photos.reduce<Record<string, PhotoMeta>>((metaById, photo) => {
    if (!hasMeta(photo)) return metaById;

    metaById[photo.id] = {
      date: photo.date,
      location: photo.location,
      camera: photo.camera,
      lens: photo.lens,
      aperture: photo.aperture,
      shutter: photo.shutter,
      iso: photo.iso,
      focalLength: photo.focalLength,
    };

    return metaById;
  }, Object.create(null));
}

export function toReferencedPhoto(photo: CmsSiteSettings["heroPhoto"]): Photo | undefined {
  const src = resolvePhotoSrc(photo?.src, photo?.legacyPublicPath, matchingStaticPhoto(photo));
  if (photo?.isHidden || photo?.categoryIsVisible === false || !photo?.id || !src || !photo.title || !photo.filename) {
    return undefined;
  }

  return {
    id: photo.id,
    src,
    liveVideoUrl: photo.liveVideoUrl ?? undefined,
    title: photo.title,
    slug: photo.slug,
    category: photo.category ?? "",
    categoryId: photo.categoryId ?? undefined,
    altText: photo.altText ?? undefined,
    caption: photo.caption ?? undefined,
    credit: photo.credit ?? undefined,
    filename: photo.filename,
    width: photo.width || 1,
    height: photo.height || 1,
  };
}

function uniquePhotosById(...groups: Photo[][]) {
  const seen = new Set<string>();

  return groups.flat().filter((photo) => {
    if (seen.has(photo.id)) return false;
    seen.add(photo.id);
    return true;
  });
}

function collectHomepageReferencedPhotos(layout: CmsHomepageLayout | null | undefined) {
  if (!layout) {
    return [];
  }

  const referenced = [
    ...(layout.featureCards?.map((card) => card.photo) ?? []),
    ...(layout.landscapePhotos ?? []),
    ...(layout.quietPhotos ?? []),
    layout.bannerOnePhoto,
    ...(layout.cityPhotos ?? []),
    layout.plantsHeroPhoto,
    ...(layout.plantsCarouselPhotos ?? []),
    layout.plantsFeaturePhoto,
    ...(layout.plantsStackPhotos ?? []),
    ...(layout.plantsSquarePhotos ?? []),
  ];

  return referenced.flatMap((photo) => {
    const resolved = toReferencedPhoto(photo);
    return resolved ? [resolved] : [];
  });
}

function collectPhotobalconyReferencedPhotos(layout: CmsPhotobalconyLayout | null | undefined) {
  if (!layout) {
    return [];
  }

  const referenced = [
    layout.heroPhoto,
    ...(layout.mayPhotos ?? []),
    ...(layout.marchPortraitPhotos ?? []),
    ...(layout.marchWidePhotos ?? []),
    ...(layout.februaryPhotos ?? []),
    ...(layout.januaryPhotos ?? []),
    ...(layout.winterPhotos ?? []),
    ...(layout.summerPhotos ?? []),
  ];

  return referenced.flatMap((photo) => {
    const resolved = toReferencedPhoto(photo);
    return resolved ? [resolved] : [];
  });
}

function toPhotoStories(stories: CmsStory[], photos: Photo[], placements: { has(id: string): boolean }) {
  const photosById = new Map(photos.map((photo) => [photo.id, photo]));
  return [...stories].sort(compareStories).reduce<Record<string, PhotoStory[]>>((byId, story) => {
    const cover = story.coverPhoto;
    if (!cover?.id || !storyIsPlaced(cover.id, story.independent, placements) || !photosById.has(cover.id) || !story.title) return byId;

    const entry: PhotoStory = {
      title: story.title,
      coverFocus: cover?.hotspot,
      slug: story.slug,
      publishedAt: story.publishedAt,
      orderRank: story.orderRank,
      isPinned: story.isPinned,
      pinOrder: story.pinOrder,
      excerpt: story.excerpt ?? "",
      body: blocksToLines(story.body),
      richBody: story.body?.flatMap((block) => block?._type ? [{ ...block, _type: block._type }] : []),
      relatedPhotos: [...new Set(story.relatedPhotos?.map((photo) => photo?.id))].flatMap((id) => {
        const photo = id && id !== cover?.id ? photosById.get(id) : undefined;
        return photo ? [photo] : [];
      }),
    };

    (byId[cover.id] ??= []).push(entry);
    return byId;
  }, Object.create(null));
}

export function toAboutData(settings: CmsSiteSettings | null | undefined): AboutData {
  if (!settings) {
    return staticAboutData;
  }

  const image = settings.aboutImage;
  const bio = blocksToLines(settings.aboutBio);
  return {
    name: settings.aboutName || staticAboutData.name,
    location: settings.aboutLocation || staticAboutData.location,
    bio: bio.length ? bio : staticAboutData.bio,
    richBio: settings.aboutBio?.filter((block) => block._type === "block" && blockToText(block)),
    image: image?.src && image.width && image.height
      ? {
          src: `${image.src}?w=1600&q=85&auto=format&fit=max`,
          width: image.width,
          height: image.height,
          alt: image.alt ?? "",
          caption: image.caption,
        }
      : staticAboutData.image,
    gear: settings.gear?.flatMap((item) => (item.name && item.value ? [{ name: item.name, value: item.value }] : [])) ?? staticAboutData.gear,
    contact:
      settings.socialLinks?.flatMap((item) =>
        item.label && item.value && item.href ? [{ label: item.label, value: item.value, href: item.href }] : [],
      ) ?? staticAboutData.contact,
  };
}

function photosById(photos: Photo[]) {
  return new Map(photos.map((photo) => [photo.id, photo]));
}

function resolvePhotoIds(photoMap: Map<string, Photo>, ids: string[] | undefined) {
  const resolved = ids?.flatMap((id) => {
    const photo = photoMap.get(id);
    return photo ? [photo] : [];
  });

  return resolved?.length ? resolved : undefined;
}

function resolvePhotoId(photoMap: Map<string, Photo>, id: string | undefined) {
  return id ? photoMap.get(id) : undefined;
}

function resolveLayoutPhotos(
  photoMap: Map<string, Photo>,
  ids: string[] | undefined,
  referencedPhotos: CmsPhotobalconyLayout["summerPhotos"],
) {
  const maxLength = Math.max(ids?.length ?? 0, referencedPhotos?.length ?? 0);
  const seen = new Set<string>();
  const resolved: Photo[] = [];

  for (let index = 0; index < maxLength; index += 1) {
    const photo =
      resolvePhotoId(photoMap, ids?.[index]) ??
      toReferencedPhoto(referencedPhotos?.[index]);

    if (!photo || seen.has(photo.id)) {
      continue;
    }

    seen.add(photo.id);
    resolved.push(photo);
  }

  return resolved;
}

function toHomepageLayout(layout: CmsHomepageLayout | null | undefined, photos: Photo[]): HomepageLayout | undefined {
  if (!layout) {
    return undefined;
  }

  const photoMap = photosById(photos);
  const featureCards = layout.featureCards
    ?.flatMap((card) => {
      const photo = resolvePhotoId(photoMap, card.photoId);
      if (!card.title || !photo) return [];

      return [
        {
          title: card.title,
          href: card.href || undefined,
          photo,
        },
      ];
    })
    .slice(0, 3);

  return {
    featureCards: featureCards?.length ? featureCards : undefined,
    landscapePhotos: resolvePhotoIds(photoMap, layout.landscapePhotoIds),
    quietPhotos: resolvePhotoIds(photoMap, layout.quietPhotoIds),
    bannerOnePhoto: resolvePhotoId(photoMap, layout.bannerOnePhotoId),
    cityPhotos: resolvePhotoIds(photoMap, layout.cityPhotoIds),
    plantsHeroPhoto: resolvePhotoId(photoMap, layout.plantsHeroPhotoId),
    plantsCarouselPhotos: resolvePhotoIds(photoMap, layout.plantsCarouselPhotoIds),
    plantsFeaturePhoto: resolvePhotoId(photoMap, layout.plantsFeaturePhotoId),
    plantsStackPhotos: resolvePhotoIds(photoMap, layout.plantsStackPhotoIds),
    plantsSquarePhotos: resolvePhotoIds(photoMap, layout.plantsSquarePhotoIds),
  };
}

function toPhotobalconyLayout(
  layout: CmsPhotobalconyLayout | null | undefined,
  photos: Photo[],
): PhotobalconyLayout | undefined {
  if (!layout) {
    return undefined;
  }

  const photoMap = photosById(photos);

  return {
    heroPhoto: resolvePhotoId(photoMap, layout.heroPhotoId) ?? toReferencedPhoto(layout.heroPhoto),
    mayTitle: layout.mayTitle,
    marchTitle: layout.marchTitle,
    februaryTitle: layout.februaryTitle,
    januaryTitle: layout.januaryTitle,
    winterTitle: layout.winterTitle,
    summerTitle: layout.summerTitle,
    mayPhotos: resolveLayoutPhotos(photoMap, layout.mayPhotoIds, layout.mayPhotos),
    marchPortraitPhotos: resolveLayoutPhotos(photoMap, layout.marchPortraitPhotoIds, layout.marchPortraitPhotos),
    marchWidePhotos: resolveLayoutPhotos(photoMap, layout.marchWidePhotoIds, layout.marchWidePhotos),
    februaryPhotos: resolveLayoutPhotos(photoMap, layout.februaryPhotoIds, layout.februaryPhotos),
    januaryPhotos: resolveLayoutPhotos(photoMap, layout.januaryPhotoIds, layout.januaryPhotos),
    winterPhotos: resolveLayoutPhotos(photoMap, layout.winterPhotoIds, layout.winterPhotos),
    summerPhotos: resolveLayoutPhotos(photoMap, layout.summerPhotoIds, layout.summerPhotos),
  };
}

export type CmsGalleryDocuments = {
  photos: CmsPhoto[];
  stories: CmsStory[];
  siteSettings: CmsSiteSettings | null;
  homepageLayout: CmsHomepageLayout | null;
  photobalconyLayout: CmsPhotobalconyLayout | null;
  pageContent?: CmsPageContent[] | null;
};

export type CmsStoryDocument = Pick<CmsGalleryDocuments, "photos" | "stories" | "siteSettings">;

export function adaptStoryDocument(documents: CmsStoryDocument): GalleryContent {
  const photos = documents.photos.map(toPhoto).filter((photo): photo is Photo => photo !== null);
  const covers = new Set(documents.stories.flatMap(story => story.coverPhoto?.id ? [story.coverPhoto.id] : []));
  return {
    ...staticContent,
    photos,
    photoMeta: toPhotoMeta(documents.photos),
    photoStories: toPhotoStories(documents.stories, photos, covers),
    aboutData: toAboutData(documents.siteSettings),
    siteTitle: documents.siteSettings?.siteTitle?.trim() || undefined,
    source: "cms",
    isLoading: false,
  };
}

export function validateGalleryContent(documents: CmsGalleryDocuments, balconyPlacements = documents.photobalconyLayout) {
  const content = toGalleryContent(documents, balconyPlacements);
  if (!content.photos.length) throw new Error("Sanity returned no publishable photos");
  return content;
}

const pendingCatalog: GalleryContent = {
  ...staticContent, photos: [], photoMeta: {}, photoStories: {}, isLoading: true,
};

function readsPageContent() {
  return usesPublishedPageContent(import.meta.env.VITE_PAGE_CONTENT_MODE, window.location.search);
}

export type CatalogDocuments = Omit<CmsGalleryDocuments, "stories"> & { storyCoverIds: string[]; independentCoverIds?: string[] };
type GalleryCatalogPage = CatalogPage | "exhibitions";

async function loadCatalogContent(page: GalleryCatalogPage): Promise<GalleryContent> {
  if (page === "exhibitions") {
    const { settings, hero } = await fetchCms<{ settings: CmsSiteSettings | null; hero: CmsSiteSettings["heroPhoto"] }>(
      cmsExhibitionsQuery(readsPageContent()),
    );
    return {
      ...pendingCatalog, catalogPages: [], source: "cms", isLoading: false,
      siteTitle: settings?.siteTitle?.trim(), aboutData: toAboutData(settings), heroPhoto: toReferencedPhoto(hero),
    };
  }
  const [documents, archiveModule] = await Promise.all([
    fetchPreloadedCms<CatalogDocuments>(cmsCatalogQuery(page, readsPageContent())),
    page === "archive" ? import("./yearArchive") : undefined,
  ]);
  if (archiveModule) {
    const query = new URLSearchParams(location.search);
    const timeline = location.pathname === "/archive" && !["view", "month", "saved", "picks", "layout"].some(key => query.has(key));
    return adaptCatalog(page, documents, photos => archiveModule.prepareArchive(photos, timeline));
  }
  return adaptCatalog(page, documents);
}

export function adaptCatalog(page: CatalogPage, documents: CatalogDocuments, prepare?: typeof prepareArchive): GalleryContent {
  const { siteSettings, pageContent } = documents;
  const photos = documents.photos.map(record => toPhoto(page === "archive" && !record.title ? { ...record, title: record.filename } : record))
    .filter((photo): photo is Photo => photo !== null);
  const placements = pagePhotoPlacements(adaptPublishedPages(pageContent ?? [], photos), photos, {
    home: documents.homepageLayout, balcony: documents.photobalconyLayout, hero: siteSettings?.heroPhoto,
  });
  return {
    ...pendingCatalog,
    photos,
    archive: prepare?.(photos),
    aboutData: toAboutData(siteSettings),
    heroPhoto: toReferencedPhoto(siteSettings?.heroPhoto),
    siteTitle: siteSettings?.siteTitle?.trim(),
    catalogPages: pageContent?.filter(document => document.pageKey === page) ?? [],
    catalogPlacements: placements,
    storyCoverIds: documents.storyCoverIds.filter(id => storyIsPlaced(id, documents.independentCoverIds?.includes(id), placements)),
    source: "cms", isLoading: false,
  };
}

type CatalogPhotoDetail = Pick<GalleryContent, "photoMeta" | "photoStories">;

function catalogPhotoDetailLoader(content: GalleryContent) {
  const details = new Map<string, Promise<CatalogPhotoDetail>>();
  async function load(id: string) {
    const { photos, stories } = await fetchCms<Pick<CmsGalleryDocuments, "photos" | "stories">>(cmsAboutPhotosQuery([id]));
    const photoMeta = toPhotoMeta(photos);
    const photoStories = content.catalogPlacements ? toPhotoStories(stories, content.photos, content.catalogPlacements) : {};
    return { photoMeta, photoStories };
  }
  return (id: string) => {
    const request = details.get(id) ?? load(id).catch((error: unknown) => { details.delete(id); throw error; });
    details.set(id, request);
    return request;
  };
}

export function useCatalogPhotoDetail(content?: GalleryContent, id?: string) {
  const load = useMemo(() => content && catalogPhotoDetailLoader(content), [content]);
  const [result, setResult] = useState<{ id: string; detail?: CatalogPhotoDetail; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id || !load) { setResult(undefined); return; }
    let active = true;
    load(id).then(
      (detail) => { if (active) setResult({ id, detail }); },
      () => { if (active) setResult({ id, failed: true }); },
    );
    return () => { active = false; };
  }, [id, load, attempt]);
  const current = result?.id === id ? result : undefined;
  return { detail: current?.detail, retry: current?.failed ? () => { setResult(undefined); setAttempt(value => value + 1); } : undefined };
}

async function loadAboutContent(): Promise<GalleryContent> {
  const readPages = usesPublishedPageContent(import.meta.env.VITE_PAGE_CONTENT_MODE, window.location.search);
  const { siteSettings, pageContent } = readPages
    ? await fetchPreloadedCms<{ siteSettings: CmsSiteSettings | null; pageContent: CmsPageContent[] }>(cmsAboutQuery)
    : { siteSettings: await fetchPreloadedCms<CmsSiteSettings | null>(cmsSiteSettingsQuery), pageContent: [] };

  const photoIds = new Set<string>();
  for (const block of siteSettings?.aboutBio ?? []) {
    for (const mark of block.markDefs ?? []) {
      if (mark._type === "photoLink" && mark.photo?._ref) photoIds.add(mark.photo._ref);
    }
  }
  for (const section of pageContent.flatMap((page) => page.photoModules ?? [])) {
    const references = section.type === "gallerySlot" && section.sourceMode === "category"
      ? section.photos?.slice(0, galleryPhotoLimit(section)) ?? []
      : sectionPhotoReferences(section);
    for (const ref of references) {
      if (ref?.id && !ref.isHidden && ref.categoryIsVisible !== false) photoIds.add(ref.id);
    }
  }
  const ids = [...photoIds].sort();
  const snapshot = ids.length
    ? await fetchCms<CmsPlacementSnapshot & { stories: CmsStory[] }>(cmsAboutPhotosQuery(ids, true))
    : undefined;
  const { photos: records, stories } = snapshot ?? { photos: [], stories: [] };
  const photos = records.map(toPhoto).filter((photo): photo is Photo => photo !== null);
  const placements = snapshot ? resolveCmsPlacements(snapshot, readPages) : new Set<string>();
  return {
    photos,
    photoMeta: toPhotoMeta(records),
    photoStories: toPhotoStories(stories, photos, placements),
    aboutPages: pageContent,
    aboutData: toAboutData(siteSettings),
    siteTitle: siteSettings?.siteTitle?.trim() || undefined,
    heroPhoto: toReferencedPhoto(siteSettings?.heroPhoto),
    source: "cms",
    isLoading: false,
  };
}

type HomeHeroResult = { photo?: Photo; entryHero?: HomeEntry["hero"] };

async function readHomeEntry(readPages: boolean): Promise<HomeEntry> {
  const early = window.__galleryHomeEntry;
  try {
    if (early && early.readPages === readPages) {
      const result = await early.request;
      if (window.__galleryHomeEntry === early) delete window.__galleryHomeEntry;
      if (result) return result;
    } else {
      return await fetchPreloadedCms<HomeEntry>(cmsHomeEntryQuery(readPages));
    }
  } catch {
    // The normal page and settings reads can still resolve the published hero.
  }
  return { settings: await fetchCms<CmsSiteSettings | null>(cmsSiteSettingsQuery), hero: null };
}

async function loadCmsContent({ onPublishedHero, onHomePhotoMeta, onJournalPages }: {
  onPublishedHero?: (result: HomeHeroResult) => void;
  onHomePhotoMeta?: (photoMeta: GalleryContent["photoMeta"]) => void;
  onJournalPages?: (pages: CmsPageContent[]) => void;
}): Promise<GalleryContent> {
  const readPages = usesPublishedPageContent(import.meta.env.VITE_PAGE_CONTENT_MODE, window.location.search);
  if (onPublishedHero && readPages && window.__photographyEntry && window.__galleryHomePublication) {
    const entry = window.__photographyEntry;
    onPublishedHero({ photo: toReferencedPhoto(entry.settings?.heroPhoto), entryHero: entry.hero });
    const data = await window.__galleryHomePublication;
    if (data?.photos?.length && data.notes && data.publication) {
      return validateGalleryContent({ photos: data.photos, stories: data.notes.stories, siteSettings: entry.settings,
        homepageLayout: data.homepageLayout, pageContent: data.publication.pages, photobalconyLayout: null },
        data.notes.balconyPlacements);
    }
  }
  if (onJournalPages) {
    try {
      const documents = await fetchPreloadedCms<CmsGalleryDocuments>(cmsJournalQuery(readPages));
      const content = validateGalleryContent(documents);
      onJournalPages(documents.pageContent ?? []);
      return content;
    } catch {
      // Keep the separate reads as recovery if the combined request fails.
    }
  }

  const siteSettings = onPublishedHero
    ? readHomeEntry(readPages).then(
        ({ settings, hero }) => {
          onPublishedHero({ photo: toReferencedPhoto(settings?.heroPhoto), entryHero: hero });
          return settings;
        },
        (error: unknown) => {
          onPublishedHero({});
          throw error;
        },
      )
    : fetchCms<CmsSiteSettings | null>(cmsSiteSettingsQuery);
  const storyContent = onPublishedHero
    ? fetchCms<{ stories: CmsStory[]; balconyPlacements: CmsPhotobalconyLayout | null }>(cmsHomeStoriesQuery)
    : Promise.all([fetchCms<CmsStory[]>(cmsStoriesQuery), fetchCms<CmsPhotobalconyLayout | null>(cmsPhotobalconyLayoutQuery)])
        .then(([stories, balconyPlacements]) => ({ stories, balconyPlacements }));
  const [photos, { stories, balconyPlacements }, settings, homepageLayout, pageContent] = await Promise.all([
    fetchCms<CmsPhoto[]>(cmsPhotosQuery).then((photos) => {
      // Published homepage thumbnails can open before stories and layouts finish.
      if (photos.length) onHomePhotoMeta?.(toPhotoMeta(photos));
      return photos;
    }),
    storyContent,
    siteSettings,
    fetchCms<CmsHomepageLayout | null>(cmsHomepageLayoutQuery),
    readPages ? fetchPublishedPageContent().catch(() => []) : Promise.resolve([]),
  ]);

  const content = validateGalleryContent({
    photos, stories, siteSettings: settings, homepageLayout, pageContent,
    photobalconyLayout: onPublishedHero ? null : balconyPlacements,
  }, balconyPlacements);
  onJournalPages?.(pageContent);
  return content;
}

function toGalleryContent({
  photos: cmsPhotos,
  stories: cmsStories,
  siteSettings: cmsSiteSettings,
  homepageLayout: cmsHomepageLayout,
  photobalconyLayout: cmsPhotobalconyLayout,
  pageContent,
}: CmsGalleryDocuments, balconyPlacements = cmsPhotobalconyLayout): GalleryContent {
  const cmsPhotoEntries = cmsPhotos.map(toPhoto).filter((photo): photo is Photo => photo !== null);
  const harborFallbackPhoto = staticPhoto("DSC_5026.JPG");
  const needsHarborFallback =
    harborFallbackPhoto && !cmsPhotoEntries.some((photo) => photo.filename === harborFallbackPhoto.filename);
  const photos = uniquePhotosById(
    cmsPhotoEntries,
    collectHomepageReferencedPhotos(cmsHomepageLayout),
    collectPhotobalconyReferencedPhotos(cmsPhotobalconyLayout),
    needsHarborFallback ? [harborFallbackPhoto] : [],
  );
  const heroPhoto =
    photos.find((photo) => photo.id === cmsSiteSettings?.heroPhoto?.id) ??
    toReferencedPhoto(cmsSiteSettings?.heroPhoto) ??
    photos.find((photo) => photo.isHero);

  const pages = adaptPublishedPages(pageContent ?? [], cmsPhotoEntries);
  const placements = pagePhotoPlacements(pages, cmsPhotoEntries, {
    home: cmsHomepageLayout,
    balcony: balconyPlacements,
    hero: cmsSiteSettings?.heroPhoto,
  });
  return {
    photos,
    photoMeta: toPhotoMeta(cmsPhotos),
    photoStories: toPhotoStories(cmsStories, cmsPhotoEntries, placements),
    aboutData: toAboutData(cmsSiteSettings),
    siteTitle: cmsSiteSettings?.siteTitle?.trim() || undefined,
    heroSubtitle: cmsSiteSettings?.heroSubtitle?.trim() || undefined,
    heroPhoto,
    homepageLayout: toHomepageLayout(cmsHomepageLayout, photos),
    photobalconyLayout: toPhotobalconyLayout(cmsPhotobalconyLayout, photos),
    source: "cms",
    isLoading: false,
  };
}

function readCachedCmsContent(useCacheInDevelopment: boolean, cacheKey: string): GalleryContent | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  try {
    // About can render the last CMS response while fetching fresh content.
    if (import.meta.env.DEV && !useCacheInDevelopment) {
      window.localStorage.removeItem(cacheKey);
      return undefined;
    }

    for (const key of LEGACY_CMS_CONTENT_CACHE_KEYS) {
      window.localStorage.removeItem(key);
    }

    const cached = window.localStorage.getItem(cacheKey);
    if (!cached) {
      return undefined;
    }

    const content = JSON.parse(cached) as GalleryContent & { aboutDataVersion?: number };
    if (content.source !== "cms" || !Array.isArray(content.photos)) return undefined;
    if (cacheKey === aboutContentCacheKey ? !Array.isArray(content.aboutPages) : !content.photos.length) {
      return undefined;
    }

    return {
      ...content,
      // Older sessions can keep their gallery data while using the current profile.
      aboutData: content.aboutDataVersion === ABOUT_DATA_CACHE_VERSION ? content.aboutData : staticAboutData,
      isLoading: true,
      error: undefined,
    };
  } catch {
    return undefined;
  }
}

function writeCachedCmsContent(content: GalleryContent, cacheKey: string) {
  if (typeof window === "undefined" || content.source !== "cms") {
    return;
  }

  try {
    window.localStorage.setItem(
      cacheKey,
      JSON.stringify({
        ...content,
        aboutDataVersion: ABOUT_DATA_CACHE_VERSION,
        isLoading: false,
        error: undefined,
      }),
    );
  } catch {
    // A quota error can leave stale data. If storage itself is blocked,
    // cleanup must not prevent the freshly fetched content from rendering.
    try {
      window.localStorage.removeItem(cacheKey);
    } catch { /* Storage is unavailable. */ }
  }
}

export function useGalleryContent({
  useCacheInDevelopment = false,
  loadHome = false,
  loadJournal = false,
  loadAbout = false,
  catalogPage,
  initialArchive,
  studioPreview,
}: {
  useCacheInDevelopment?: boolean;
  loadHome?: boolean;
  loadJournal?: boolean;
  loadAbout?: boolean;
  catalogPage?: GalleryCatalogPage;
  initialArchive?: GalleryContent;
  studioPreview?: StudioPreview;
} = {}) {
  const useStudioDocuments = studioPreview !== undefined;
  const cacheKey = loadAbout ? aboutContentCacheKey : loadJournal ? CMS_JOURNAL_CACHE_KEY
    : loadHome ? CMS_HOME_CACHE_KEY : CMS_CONTENT_CACHE_KEY;
  const [catalogResult, setCatalogResult] = useState<{ page: GalleryCatalogPage; content: GalleryContent }>();
  const initialReading = loadJournal ? window.__readingDocument : undefined;
  const initialStory = loadJournal ? window.__storyDocument : undefined;
  const [content, setContent] = useState<GalleryContent>(() => initialStory ? adaptStoryDocument(initialStory) : initialReading ? validateGalleryContent(initialReading) : ({
    ...(!catalogPage && !useStudioDocuments && isSanityConfigured()
      ? readCachedCmsContent(useCacheInDevelopment, cacheKey) ??
        (loadJournal || loadHome ? readCachedCmsContent(useCacheInDevelopment, CMS_CONTENT_CACHE_KEY) : undefined) ?? staticContent
      : staticContent),
    isLoading: isSanityConfigured(),
  }));
  const [publishedHero, setPublishedHero] = useState<HomeHeroResult>();
  const [journalPages, setJournalPages] = useState<CmsPageContent[] | undefined>(() => initialReading?.pageContent ?? undefined);

  useEffect(() => {
    if (initialReading || initialStory || useStudioDocuments || !isSanityConfigured()) {
      return;
    }

    let isMounted = true;
    if (catalogPage) {
      if (catalogPage === "archive" && initialArchive) return;
      setCatalogResult(undefined);
      loadCatalogContent(catalogPage).then(
        value => { if (isMounted) setCatalogResult({ page: catalogPage, content: value }); },
        (error: unknown) => { if (isMounted) setCatalogResult({ page: catalogPage, content: { ...pendingCatalog, isLoading: false, error: String(error) } }); },
      );
      return () => { isMounted = false; };
    }
    const onPublishedHero = loadHome ? (result: HomeHeroResult) => {
      if (isMounted) setPublishedHero(result);
    } : undefined;

    const onJournalPages = loadJournal ? (pages: CmsPageContent[]) => {
      if (isMounted) setJournalPages(pages);
    } : undefined;

    const onHomePhotoMeta = loadHome ? (photoMeta: GalleryContent["photoMeta"]) => {
      if (isMounted) setContent((current) => ({ ...current, photoMeta }));
    } : undefined;

    const request = loadAbout ? loadAboutContent() : loadCmsContent({ onPublishedHero, onHomePhotoMeta, onJournalPages });
    request
      .then((cmsContent) => {
        if (isMounted) {
          writeCachedCmsContent(cmsContent, cacheKey);
          setContent(cmsContent);
        }
      })
      .catch((error: unknown) => {
        if (isMounted) {
          const message = error instanceof Error ? error.message : "Failed to load Sanity content";
          setContent((currentContent) => ({
            ...currentContent,
            isLoading: false,
            error: message,
          }));
        }
      });

    return () => {
      isMounted = false;
    };
  }, [cacheKey, loadAbout, catalogPage, loadHome, loadJournal, initialArchive, initialReading, initialStory, useStudioDocuments]);

  const previewContent = useMemo(() => {
    if (!studioPreview) return undefined;
    if (studioPreview.documents) return toGalleryContent(studioPreview.documents);
    return { ...staticContent, isLoading: !studioPreview.error, error: studioPreview.error };
  }, [studioPreview]);

  const catalogContent = catalogPage === "archive" && initialArchive ? initialArchive
    : catalogResult?.page === catalogPage ? catalogResult?.content : undefined;
  return {
    content: previewContent ?? (catalogPage && isSanityConfigured() ? catalogContent ?? pendingCatalog : content),
    publishedHeroPhoto: publishedHero?.photo,
    entryHero: publishedHero?.entryHero,
    journalPages,
    isPublishedHeroLoading: loadHome && isSanityConfigured() && publishedHero === undefined,
  };
}
