import { contentPageKeys, type ContentPageKey } from "./pageContentPages.ts";
import type { GalleryPresentation } from "./homepageLayout.ts";
import type { PhotoFocus } from "./photoFocus.ts";

export type CmsPhoto = {
  id: string;
  updatedAt?: string;
  legacyId?: string;
  src: string;
  liveVideoUrl?: string | null;
  archiveHash?: string | null;
  archiveColours?: (string | null)[];
  assetDate?: string | null;
  legacyPublicPath?: string;
  title: string;
  slug?: string;
  category?: string;
  categoryId?: string;
  subjects?: string[];
  conditions?: string[];
  place?: { id?: string; title?: string };
  spot?: string;
  filename: string;
  width: number;
  height: number;
  isHero?: boolean;
  date?: string;
  location?: string;
  geo?: {
    latitude?: number;
    longitude?: number;
    source?: "exif" | "manual" | "estimated";
    accuracyM?: number;
    visibility?: "exact" | "approximate" | "private";
  };
  camera?: string;
  lens?: string;
  aperture?: string;
  shutter?: string;
  iso?: number;
  focalLength?: string;
  altText?: string;
  caption?: string;
  credit?: string;
};

export type CmsMapRoute = {
  id: string;
  title: string;
  slug?: string;
  sourceRouteId?: string;
  subtitle?: string;
  sourceLabel?: string;
  color?: string;
  photoSelection?: "manual" | "gps";
  isVisible?: boolean;
  trackUrl?: string;
  trackPoints?: { latitude?: number; longitude?: number; elevationM?: number }[];
  stats?: { distance?: string; duration?: string; ascent?: string };
  stops?: {
    id?: string;
    title?: string;
    localTitle?: string;
    coordinate?: [number, number];
    trackIndex?: number;
    distanceKm?: number;
    time?: string;
    elevationM?: number;
    note?: string;
    photoIds?: string[];
  }[];
};

export type CmsStory = {
  id: string;
  title: string;
  slug?: string;
  excerpt?: string;
  publishedAt?: string;
  updatedAt?: string;
  orderRank?: string;
  independent?: boolean;
  isPinned?: boolean;
  pinOrder?: number;
  body?: PortableTextBlock[];
  coverPhoto?: CmsStoryPhoto;
  relatedPhotos?: CmsStoryPhoto[];
};

export type CmsSiteSettings = {
  siteTitle?: string;
  heroPhoto?: CmsStoryPhoto;
  heroSubtitle?: string;
  aboutName?: string;
  aboutLocation?: string;
  aboutBio?: CmsAboutBioBlock[];
  aboutImage?: {
    src?: string;
    alt?: string;
    caption?: string;
    width?: number;
    height?: number;
  } | null;
  gear?: { name?: string; value?: string }[];
  socialLinks?: { label?: string; value?: string; href?: string }[];
};

export type CmsHomepageLayout = {
  featureCards?: { title?: string; href?: string; photoId?: string; photo?: CmsStoryPhoto }[];
  landscapePhotoIds?: string[];
  landscapePhotos?: CmsStoryPhoto[];
  quietPhotoIds?: string[];
  quietPhotos?: CmsStoryPhoto[];
  bannerOnePhotoId?: string;
  bannerOnePhoto?: CmsStoryPhoto;
  cityPhotoIds?: string[];
  cityPhotos?: CmsStoryPhoto[];
  plantsHeroPhotoId?: string;
  plantsHeroPhoto?: CmsStoryPhoto;
  plantsCarouselPhotoIds?: string[];
  plantsCarouselPhotos?: CmsStoryPhoto[];
  plantsFeaturePhotoId?: string;
  plantsFeaturePhoto?: CmsStoryPhoto;
  plantsStackPhotoIds?: string[];
  plantsStackPhotos?: CmsStoryPhoto[];
  plantsSquarePhotoIds?: string[];
  plantsSquarePhotos?: CmsStoryPhoto[];
};

export type CmsPhotobalconyLayout = {
  heroPhotoId?: string;
  heroPhoto?: CmsStoryPhoto;
  mayTitle?: string;
  marchTitle?: string;
  februaryTitle?: string;
  januaryTitle?: string;
  winterTitle?: string;
  summerTitle?: string;
  mayPhotoIds?: string[];
  mayPhotos?: CmsStoryPhoto[];
  marchPortraitPhotoIds?: string[];
  marchPortraitPhotos?: CmsStoryPhoto[];
  marchWidePhotoIds?: string[];
  marchWidePhotos?: CmsStoryPhoto[];
  februaryPhotoIds?: string[];
  februaryPhotos?: CmsStoryPhoto[];
  januaryPhotoIds?: string[];
  januaryPhotos?: CmsStoryPhoto[];
  winterPhotoIds?: string[];
  winterPhotos?: CmsStoryPhoto[];
  summerPhotoIds?: string[];
  summerPhotos?: CmsStoryPhoto[];
};

export type CmsBalconyChapter = {
  id: string;
  title?: string;
  isVisible?: boolean;
  galleries?: { id: string; presentation?: string; isVisible?: boolean; photos?: CmsStoryPhoto[] }[];
};

export type CmsPageContent = {
  id: string;
  pageKey: ContentPageKey;
  title: string;
  subtitle?: string;
  heroPhoto?: CmsStoryPhoto;
  modulesPosition?: "before" | "after";
  sections?: CmsPageSection[];
  extraSections?: CmsPageSection[];
  photoModules?: CmsPageSection[];
  balconyChapters?: CmsBalconyChapter[] | null;
};

type CmsPageSectionBase = {
  id?: string;
  title?: string;
  description?: string;
  isVisible?: boolean;
};

export type CmsPageSection =
  | (CmsPageSectionBase & {
      type: "heroSlot";
      photo?: CmsStoryPhoto;
      linkPage?: ContentPageKey;
      linkLabel?: string;
      linkTarget?: string;
    })
  | (CmsPageSectionBase & {
      type: "featureCardsSlot";
      cards?: { id?: string; title?: string; photo?: CmsStoryPhoto; linkPage?: ContentPageKey; linkLabel?: string; linkTarget?: string }[];
    })
  | (CmsPageSectionBase & {
      type: "gallerySlot";
      slotKey?: "landscape" | "quiet" | "city" | "harborCarousel" | "harborStack" | "harborSquare";
      presentation?: GalleryPresentation;
      sourceMode?: "manual" | "category";
      photos?: CmsStoryPhoto[];
      categoryPhotos?: CmsStoryPhoto[];
      category?: { id?: string; title?: string; isVisible?: boolean };
      limit?: number;
    })
  | (CmsPageSectionBase & {
      type: "bannerSlot";
      slotKey?: "bannerOne" | "harbor";
      photo?: CmsStoryPhoto;
      linkPage?: ContentPageKey;
      linkLabel?: string;
      linkTarget?: string;
    })
  | (CmsPageSectionBase & {
      type: "harborSlot";
      heroPhoto?: CmsStoryPhoto;
      carouselPhotos?: CmsStoryPhoto[];
      featurePhoto?: CmsStoryPhoto;
      stackPhotos?: CmsStoryPhoto[];
      squarePhotos?: CmsStoryPhoto[];
    })
  | (CmsPageSectionBase & {
      type: "balconyPeriodSlot";
      periodKey?: "may" | "marchPortraits" | "marchWide" | "february" | "january" | "winter" | "summer";
      photos?: CmsStoryPhoto[];
    });

export type PortableTextBlock = {
  _type?: string;
  children?: { text?: string }[];
};

export type CmsAboutBioBlock = PortableTextBlock & {
  _type: "block";
  markDefs?: { _type: string; _key: string; photo?: { _ref?: string } }[];
};

export type CmsStoryPhoto = {
  id?: string;
  hotspot?: PhotoFocus;
  title?: string;
  slug?: string;
  src?: string;
  liveVideoUrl?: string | null;
  isHidden?: boolean;
  categoryIsVisible?: boolean;
  legacyPublicPath?: string;
  filename?: string;
  category?: string;
  categoryId?: string;
  subjects?: string[];
  conditions?: string[];
  place?: { id?: string; title?: string };
  spot?: string;
  width?: number;
  height?: number;
  altText?: string;
  caption?: string;
  credit?: string;
};

const cmsReferencedPhotoFields = `
    "id": _id,
    "legacyId": legacyId,
    title,
    "slug": slug.current,
    "src": image.asset->url,
    "liveVideoUrl": liveVideo.asset->url,
    isHidden,
    "categoryIsVisible": category->isVisible,
    "legacyPublicPath": legacyPublicPath,
    "category": category->title,
    "categoryId": category._ref,
    altText,
    caption,
    credit,
    subjects,
    conditions,
    "place": select(coalesce(geo.visibility, "exact") != "private" => place->{"id": _id, title}),
    "spot": select(coalesce(geo.visibility, "exact") == "exact" => spot),
    "filename": coalesce(sourceFilename, image.asset->originalFilename),
    "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
    "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height)
`;

const visiblePhotoFilter = `
  _type == "photo" &&
  isHidden != true &&
  defined(image.asset->url) &&
  category->isVisible != false
`;
const photoOrder = "order(sortOrder asc, date desc, _id asc)";
const cmsVisiblePhotos = `*[${visiblePhotoFilter}] | ${photoOrder}`;
export const cmsPublicAssetUrlsQuery = `array::unique(*[${visiblePhotoFilter}].image.asset->url)`;

const publicPhotoCoordinates = `"location": select(geo.visibility in ["private", "approximate"] => null, location),
  "geo": geo {
    source,
    visibility,
    "latitude": select(visibility == "private" => null, visibility == "approximate" => round(latitude, 2), latitude),
    "longitude": select(visibility == "private" => null, visibility == "approximate" => round(longitude, 2), longitude)
  }`;

const cmsPhotoProjection = `{
  "id": _id,
  "updatedAt": _updatedAt,
  "legacyId": legacyId,
  "src": image.asset->url,
  "liveVideoUrl": liveVideo.asset->url,
  "archiveHash": select(defined(liveVideo.asset) => image.asset->sha1hash),
  "legacyPublicPath": legacyPublicPath,
  title,
  "slug": slug.current,
  "category": category->title,
  "categoryId": category._ref,
  altText,
  caption,
  credit,
  subjects,
  conditions,
  "place": select(coalesce(geo.visibility, "exact") != "private" => place->{"id": _id, title}),
  "spot": select(coalesce(geo.visibility, "exact") == "exact" => spot),
  "filename": coalesce(sourceFilename, image.asset->originalFilename),
  "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
  "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height),
  isHero,
  date,
  ${publicPhotoCoordinates},
  camera,
  lens,
  aperture,
  shutter,
  iso,
  focalLength
}`;

export const cmsPhotosQuery = `${cmsVisiblePhotos} ${cmsPhotoProjection}`;

export const cmsMapPhotoStopsQuery = `*[_type == "mapRoute" && isVisible != false &&
  coalesce(photoSelection, select(sourceRouteId == "gpx-trail-demo" => "gps", "manual")) != "gps" &&
  count(stops[count(photos) > 0]) > 0] | order(_updatedAt desc) {
  "id": _id, title, sourceRouteId,
  "stops": stops[defined(title) && title != "新标注点" && count(photos) > 0]{
    title, "coordinate": [coordinate.latitude, coordinate.longitude], trackIndex, "photoIds": photos[]._ref
  }
}`;

export function cmsMapRoutesQuery(onlyId?: string) {
  const selection = onlyId === undefined ? "" : ` && coalesce(sourceRouteId, "cms-" + _id) == ${JSON.stringify(onlyId)}`;
  return `*[_type == "mapRoute" && isVisible != false${selection}] | order(coalesce(sortOrder,10000) asc, _updatedAt desc) {
  "id": _id,
  title,
  "slug": slug.current,
  sourceRouteId,
  subtitle,
  sourceLabel,
  color,
  photoSelection,
  isVisible,
  "trackUrl": trackFile.asset->url,
  "trackPoints": trackPoints[]{ latitude, longitude, elevationM },
  stats,
  "stops": stops[]{
    "id": coalesce(_key, title),
    title,
    localTitle,
    "coordinate": [coordinate.latitude, coordinate.longitude],
    trackIndex,
    distanceKm,
    time,
    elevationM,
    note,
    "photoIds": photos[]._ref
  }
}`;
}

export const cmsCategoriesQuery = `*[_type == "category" && isVisible != false] | order(sortOrder asc, title asc) {
  "id": _id,
  title,
  "slug": slug.current,
  description,
  "coverPhotoId": coverPhoto->_id
}`;

export const cmsStoryPublicationFilter = `
  _type == "story" &&
  isHidden != true &&
  (!defined(publishedAt) || dateTime(publishedAt) <= dateTime(now())) &&
  defined(coverPhoto->image.asset->url) &&
  coverPhoto->isHidden != true &&
  coverPhoto->category->isVisible != false`;

export const storyOrder = 'order(coalesce(isPinned, false) desc, select(isPinned == true => coalesce(pinOrder, 100), 0) asc, coalesce(orderRank, "zzzzzz") asc, publishedAt desc, _id asc)';
const coverFocus = 'defined(image.hotspot) => {"hotspot": image.hotspot{x,y}}';
const cmsStoriesWithPhotoFields = (photoFields: string, filter = "", includeFocus = false) => `*[${cmsStoryPublicationFilter}${filter}] | ${storyOrder} {
  "id": _id,
  "updatedAt": _updatedAt,
  title,
  "slug": slug.current,
  excerpt,
  publishedAt,
  orderRank,
  independent == true => {independent},
  isPinned,
  pinOrder,
  body[] {
    ...,
    _type == "image" => {
      "src": asset->url,
      "width": asset->metadata.dimensions.width,
      "height": asset->metadata.dimensions.height
    }
  },
  "coverPhoto": coverPhoto->{${photoFields}${includeFocus ? ", " + coverFocus : ""}},
  "relatedPhotos": relatedPhotos[]->{${photoFields}}
}`;

export const cmsStoriesQuery = cmsStoriesWithPhotoFields(cmsReferencedPhotoFields, "", true);

const siteSettingsWithHero = (heroFields: string) => `*[_type == "siteSettings"] | order((_id == "siteSettings-main") desc, _id asc)[0] {
  siteTitle,
  "heroPhoto": heroPhoto->{${heroFields}},
  heroSubtitle,
  aboutName,
  aboutLocation,
  aboutBio,
  aboutImage {
    "src": asset->url,
    alt,
    caption,
    "width": asset->metadata.dimensions.width,
    "height": asset->metadata.dimensions.height
  },
  gear,
  socialLinks
}`;

export const cmsSiteSettingsQuery = siteSettingsWithHero(cmsReferencedPhotoFields);

// The exhibition index has its own programme. Only the footer and share
// metadata need site data. Resolve the public cover without reading the grid.
export function cmsExhibitionsQuery(readPages: boolean) {
  const file = "coalesce(sourceFilename, image.asset->originalFilename)";
  const visible = `${visiblePhotoFilter} && length(title) > 0 && length(${file}) > 0`;
  const cover = `{"id": _id, title, "src": image.asset->url, "filename": ${file}}`;
  const home = readPages ? `*[_id == "pageContent-home" && _type == "pageContent" && pageKey == "home"][0].heroPhoto._ref` : "null";
  return `{
    "settings": *[_type == "siteSettings"] | order((_id == "siteSettings-main") desc, _id asc)[0]{
      siteTitle, aboutName, socialLinks, "cover": heroPhoto._ref
    },
    "home": ${home}
  }{settings, "hero": coalesce(
    *[_id == ^.home && ${visible}][0]${cover},
    *[_id == ^.settings.cover && ${visible}][0]${cover},
    *[${visible}] | order((isHero == true) desc, (${file} == "DSC_0638.JPG") desc, (${file} == "DSC_0257.JPG") desc,
      sortOrder asc, date desc, _id asc)[0]${cover}
  )}`.replace(/\s+/g, " ");
}

export type HomeEntry = {
  settings: CmsSiteSettings | null;
  pageTitle?: string;
  hero: { src: string; width: number; height: number } | null;
};

export type HomePrintSection = { square: boolean; assets: (string | null)[]; previewOnly?: boolean };
export const cmsHomePrintSections = `*[_id=="pageContent-home" && _type=="pageContent"][0].sections[
  isVisible!=false && (
    (_type=="gallerySlot" && sourceMode!="category" &&
      (presentation in ["stack","squareGrid","landscapeCarousel"] ||
       (!defined(presentation) && slotKey in ["harborStack","harborSquare"]))) ||
    _type in ["bannerSlot","heroSlot","featureCardsSlot"]
  )
]{
  "square": coalesce(presentation,slotKey) in ["squareGrid","harborSquare"],
  "assets": select(
    _type=="gallerySlot" => photos[]->{ "src": select(isHidden!=true && category->isVisible!=false => image.asset->url) }.src,
    _type=="featureCardsSlot" => cards[].photo->{ "src": select(isHidden!=true && category->isVisible!=false => image.asset->url) }.src,
    _type=="bannerSlot" => [photo->{ "src": select(isHidden!=true && category->isVisible!=false => image.asset->url) }.src],
    _type=="heroSlot" => [photo->{ "src": select(isHidden!=true && category->isVisible!=false => image.asset->url) }.src]
  )
}`;

// Resolve the page override and site default on one published CMS snapshot.
// An incomplete explicit override is left to the full page adapter.
export function cmsHomeEntryQuery(readPages: boolean) {
  const override = readPages ? `*[_id == "pageContent-home" && _type == "pageContent" && pageKey == "home"][0].heroPhoto->{
    title, isHidden, "categoryIsVisible": category->isVisible, "src": image.asset->url,
    "filename": coalesce(sourceFilename, image.asset->originalFilename),
    "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
    "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height)
  }` : "null";
  const pageTitle = readPages ? '*[_id == "pageContent-home" && _type == "pageContent" && pageKey == "home"][0].title' : "null";
  return `{"settings": ${cmsSiteSettingsQuery}, "override": ${override}, "pageTitle": ${pageTitle}}
    {settings, pageTitle, "selected": select(defined(override) && override.isHidden != true => override, settings.heroPhoto)}
    {settings, pageTitle, "hero": select(selected.isHidden != true && selected.categoryIsVisible != false &&
      length(selected.title) > 0 && length(selected.filename) > 0 && defined(selected.src) =>
      selected{src, "width": coalesce(width, 1), "height": coalesce(height, 1)})}`;
}

export const sanityApiVersion = "2025-02-19";

export function sanityReadQueryUrl(projectId: string, dataset: string, query: string) {
  const url = new URL(`/v${sanityApiVersion}/data/query/${encodeURIComponent(dataset)}`, `https://${projectId}.apicdn.sanity.io`);
  url.searchParams.set("query", query);
  url.searchParams.set("returnQuery", "false");
  url.searchParams.set("perspective", "published");
  return url.href;
}

export function galleryReadQueryUrl(projectId: string, dataset: string, query: string) {
  const upstream = new URL(sanityReadQueryUrl(projectId, dataset, query));
  return projectId === "zj2ik922" && dataset === "production"
    ? "/gallery-data" + upstream.pathname + upstream.search
    : upstream.href;
}

export const cmsHomepageLayoutQuery = `*[_type == "homepageLayout"][0] {
  featureCards[]{
    title,
    href,
    "photoId": photo->_id,
    "photo": photo->{${cmsReferencedPhotoFields}}
  },
  "landscapePhotoIds": landscapePhotos[]->_id,
  "landscapePhotos": landscapePhotos[]->{${cmsReferencedPhotoFields}},
  "quietPhotoIds": quietPhotos[]->_id,
  "quietPhotos": quietPhotos[]->{${cmsReferencedPhotoFields}},
  "bannerOnePhotoId": bannerOnePhoto->_id,
  "bannerOnePhoto": bannerOnePhoto->{${cmsReferencedPhotoFields}},
  "cityPhotoIds": cityPhotos[]->_id,
  "cityPhotos": cityPhotos[]->{${cmsReferencedPhotoFields}},
  "plantsHeroPhotoId": plantsHeroPhoto->_id,
  "plantsHeroPhoto": plantsHeroPhoto->{${cmsReferencedPhotoFields}},
  "plantsCarouselPhotoIds": plantsCarouselPhotos[]->_id,
  "plantsCarouselPhotos": plantsCarouselPhotos[]->{${cmsReferencedPhotoFields}},
  "plantsFeaturePhotoId": plantsFeaturePhoto->_id,
  "plantsFeaturePhoto": plantsFeaturePhoto->{${cmsReferencedPhotoFields}},
  "plantsStackPhotoIds": plantsStackPhotos[]->_id,
  "plantsStackPhotos": plantsStackPhotos[]->{${cmsReferencedPhotoFields}},
  "plantsSquarePhotoIds": plantsSquarePhotos[]->_id,
  "plantsSquarePhotos": plantsSquarePhotos[]->{${cmsReferencedPhotoFields}}
}`;

export const cmsPhotobalconyLayoutQuery = `*[_type == "photobalconyLayout"][0] {
  "heroPhotoId": heroPhoto->_id,
  "heroPhoto": heroPhoto->{${cmsReferencedPhotoFields}},
  mayTitle,
  marchTitle,
  februaryTitle,
  januaryTitle,
  winterTitle,
  summerTitle,
  "mayPhotoIds": mayPhotos[]->_id,
  "mayPhotos": mayPhotos[]->{${cmsReferencedPhotoFields}},
  "marchPortraitPhotoIds": marchPortraitPhotos[]->_id,
  "marchPortraitPhotos": marchPortraitPhotos[]->{${cmsReferencedPhotoFields}},
  "marchWidePhotoIds": marchWidePhotos[]->_id,
  "marchWidePhotos": marchWidePhotos[]->{${cmsReferencedPhotoFields}},
  "februaryPhotoIds": februaryPhotos[]->_id,
  "februaryPhotos": februaryPhotos[]->{${cmsReferencedPhotoFields}},
  "januaryPhotoIds": januaryPhotos[]->_id,
  "januaryPhotos": januaryPhotos[]->{${cmsReferencedPhotoFields}},
  "winterPhotoIds": winterPhotos[]->_id,
  "winterPhotos": winterPhotos[]->{${cmsReferencedPhotoFields}},
  "summerPhotoIds": summerPhotos[]->_id,
  "summerPhotos": summerPhotos[]->{${cmsReferencedPhotoFields}}
}`;

const cmsPagePhotoFields = `
  "id": _id,
  title,
  "slug": slug.current,
  "src": image.asset->url,
  "liveVideoUrl": liveVideo.asset->url,
  isHidden,
  "categoryIsVisible": category->isVisible,
  "category": category->title,
  "categoryId": category._ref,
  "filename": coalesce(sourceFilename, image.asset->originalFilename),
  altText,
  caption,
  credit,
  "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
  "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height)
`;

const cmsPageSectionFields = (photoFields: string, overrides = "") => `{
    "id": _key,
    "type": _type,
    title,
    description,
    isVisible,
    slotKey,
    presentation,
    sourceMode,
    limit,
    linkLabel,
    linkTarget,
    linkPage,
    periodKey,
    "photo": photo->{${photoFields}},
    "photos": photos[]->{${photoFields}},
    "category": category->{"id": _id, title, isVisible},
    _type == "harborSlot" => {
      "heroPhoto": heroPhoto->{${photoFields}},
      "carouselPhotos": carouselPhotos[]->{${photoFields}},
      "featurePhoto": featurePhoto->{${photoFields}},
      "stackPhotos": stackPhotos[]->{${photoFields}},
      "squarePhotos": squarePhotos[]->{${photoFields}}
    },
    cards[] {
      "id": _key,
      title,
      linkLabel,
      linkTarget,
      linkPage,
      "photo": photo->{${photoFields}}
    }${overrides}
}`;

const cmsPageContentFields = (photoFields = cmsPagePhotoFields, heroFields = photoFields, moduleOverrides = "") => `{
  "id": _id,
  pageKey,
  title,
  subtitle,
  modulesPosition,
  "heroPhoto": heroPhoto->{${heroFields}},
  balconyChapters[] {
    "id": _key,
    title,
    isVisible,
    galleries[] {
      "id": _key,
      presentation,
      isVisible,
      "photos": photos[]->{${photoFields}}
    }
  },
  "sections": select(pageKey == "photobalcony" => sections[]{
    "id": _key, "type": _type, title, isVisible, periodKey,
    "photo": photo->{${photoFields}},
    "photos": photos[]->{${photoFields}}
  }),
  "photoModules": select(pageKey == "photobalcony" => extraSections, sections)[] ${cmsPageSectionFields(photoFields, moduleOverrides)}
}`;

const publishedPageSelector = `*[_type == "pageContent" && _id in ${JSON.stringify(contentPageKeys.map((key) => `pageContent-${key}`))}]`;
export const cmsPageContentQuery = `${publishedPageSelector} ${cmsPageContentFields()}`;

const publishedStoryCoverIds = `array::unique(*[${cmsStoryPublicationFilter} && defined(title) && title != ""].coverPhoto._ref)`;
const independentCoverIds = `array::unique(*[independent == true && ${cmsStoryPublicationFilter} && defined(title) && title != ""].coverPhoto._ref)`;

export const cmsPublishedPagesQuery = `{"pages": ${publishedPageSelector} ${cmsPageContentFields(cmsPagePhotoFields, cmsPagePhotoFields + ', "lqip": image.asset->metadata.lqip')}, "storyCoverIds": ${publishedStoryCoverIds}, "independentCoverIds": ${independentCoverIds}}`;

// Resolve category galleries in the published catalogue order. Project only
// the homepage modules here, so the entry document needn't wait for other pages.
const pageCategoryPhotos = (fields: string) => `*[${visiblePhotoFilter} && category._ref == ^.category._ref && defined(^.category._ref)
    && length(title) > 0 && length(coalesce(sourceFilename, image.asset->originalFilename)) > 0]
    | ${photoOrder}[0...48]{${fields}}`;

const homeCategory = `, _type == "gallerySlot" && sourceMode == "category" && coalesce(presentation, "") != "panorama" => {
  "sourceMode": "manual", "limit": coalesce(limit, 18),
  "photos": ${pageCategoryPhotos(cmsPagePhotoFields)}
}`;
const resolvedCategoryPhotos = (photoFields: string) => `, _type == "gallerySlot" && isVisible != false && sourceMode == "category" => {
  "categoryPhotos": ${pageCategoryPhotos(photoFields)}
}`;
export const cmsHomeEntryModules = `*[_id=="pageContent-home" && _type=="pageContent" && pageKey=="home"][0]{
  "id": _id, pageKey, title, "photoModules": sections[isVisible != false][] ${cmsPageSectionFields(cmsPagePhotoFields, homeCategory)}
}`;

// The adapter displays at most 48 photos per category gallery. Resolve their
// IDs in the same order as the full catalogue, including its visibility rules.
const aboutReference = '"id": _id, isHidden, "categoryIsVisible": category->isVisible';
const aboutCategoryPhotos = `, _type == "gallerySlot" && sourceMode == "category" => {
  "photos": *[${visiblePhotoFilter} && category._ref == ^.category._ref && defined(^.category._ref)
    && length(title) > 0 && length(coalesce(sourceFilename, image.asset->originalFilename)) > 0]
    | ${photoOrder}[0...48]{"id": _id}
}`;
export const aboutContentCacheKey = "queenstown.cmsAbout.v2";
export const cmsAboutQuery = `{
  "siteSettings": ${cmsSiteSettingsQuery},
  "pageContent": *[_id == "pageContent-about" && _type == "pageContent" && pageKey == "about"]{
    "id": _id, pageKey, title, subtitle, modulesPosition,
    "photoModules": sections[isVisible != false][] ${cmsPageSectionFields(aboutReference, aboutCategoryPhotos)}
  }
}`;

export const cmsAboutEntryQuery = `{"siteSettings": ${cmsSiteSettingsQuery}}{
  siteSettings,
  "photos": *[${visiblePhotoFilter} && _id in ^.siteSettings.aboutBio[].markDefs[_type == "photoLink"].photo._ref] ${cmsPhotoProjection}
}`;

export function cmsAboutPhotosQuery(ids: string[], includePlacements = false) {
  const selected = JSON.stringify(ids);
  return `{
    "photos": *[${visiblePhotoFilter} && _id in ${selected}] | ${photoOrder} ${cmsPhotoProjection},
    "stories": ${cmsStoriesWithPhotoFields('"id": _id', ` && coverPhoto._ref in ${selected}`)}
    ${includePlacements ? ", " + usagePlacements : ""}
  }`;
}

export type CatalogPage = "map" | "archive";

export function cmsCatalogQuery(page: CatalogPage, readPages: boolean) {
  const query = `{
    "photos": ${cmsVisiblePhotos} {
      "id": _id, title, "slug": slug.current, "src": image.asset->url,
      "filename": coalesce(sourceFilename, image.asset->originalFilename),
      "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
      "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height),
      "category": category->title, "categoryId": category._ref,
      defined(legacyId) => {legacyId},
      defined(altText) => {altText}, defined(caption) => {caption}, defined(credit) => {credit},
      ${page === "archive" ? `"archiveHash": image.asset->sha1hash,
      "assetDate": image.asset->metadata.exif.DateTimeOriginal,
      defined(focalLength) => {focalLength},
      defined(place) && coalesce(geo.visibility, "exact") != "private" => {"place": place->{title}},
      geo.visibility == "private" => {"geo": {"visibility": "private"}},
      "archiveColours": [image.asset->metadata.palette.dominant.background, image.asset->metadata.palette.vibrant.background,
        image.asset->metadata.palette.muted.background, image.asset->metadata.palette.darkMuted.background, image.asset->metadata.palette.lightMuted.background],
      defined(liveVideo.asset) => {"liveVideoUrl": liveVideo.asset->url, date}` : `defined(liveVideo.asset) => {"liveVideoUrl": liveVideo.asset->url, date, "archiveHash": image.asset->sha1hash},
      defined(place) && coalesce(geo.visibility, "exact") != "private" => {"place": place->{title}},
      defined(spot) && coalesce(geo.visibility, "exact") == "exact" => {spot},
      ${publicPhotoCoordinates}`}
    },
    "siteSettings": ${cmsSiteSettingsQuery},
    "storyCoverIds": ${publishedStoryCoverIds}, "independentCoverIds": ${independentCoverIds},
    ${cmsPlacementReferences(readPages)}
  }`;
  // Keep the archive GET request below common 8 KiB proxy limits.
  return query.replace(/\s*([,:{}])\s*/g, "$1").replace(/\s+/g, " ");
}

const cmsBalconyPlacementIds = `*[_type == "photobalconyLayout"][0] {
      "heroPhotoId": heroPhoto->_id,
      "mayPhotoIds": mayPhotos[]->_id,
      "marchPortraitPhotoIds": marchPortraitPhotos[]->_id,
      "marchWidePhotoIds": marchWidePhotos[]->_id,
      "februaryPhotoIds": februaryPhotos[]->_id,
      "januaryPhotoIds": januaryPhotos[]->_id,
      "winterPhotoIds": winterPhotos[]->_id,
      "summerPhotoIds": summerPhotos[]->_id
    }`;

// The homepage lightbox resolves story references against its public photo
// catalogue. Only the IDs of legacy balcony placements affect publication.
export const cmsHomeStoriesQuery = `{
  "stories": ${cmsStoriesWithPhotoFields('"id": _id')},
  "balconyPlacements": ${cmsBalconyPlacementIds}
}`;

const cmsHomePlacementIds = `*[_type == "homepageLayout"][0] {
      featureCards[]{"photoId": photo->_id},
      "landscapePhotoIds": landscapePhotos[]->_id,
      "quietPhotoIds": quietPhotos[]->_id,
      "bannerOnePhotoId": bannerOnePhoto->_id,
      "cityPhotoIds": cityPhotos[]->_id,
      "plantsHeroPhotoId": plantsHeroPhoto->_id,
      "plantsCarouselPhotoIds": plantsCarouselPhotos[]->_id,
      "plantsFeaturePhotoId": plantsFeaturePhoto->_id,
      "plantsStackPhotoIds": plantsStackPhotos[]->_id,
      "plantsSquarePhotoIds": plantsSquarePhotos[]->_id
    }`;

export function cmsPlacementReferences(readPages: boolean) {
  const pageReferences = cmsPageContentFields(aboutReference);
  return `"homepageLayout": ${cmsHomePlacementIds},
    "photobalconyLayout": ${cmsBalconyPlacementIds},
    "pageContent": ${readPages ? `${publishedPageSelector} ${pageReferences}` : "[]"}`;
}

// Use the same public projections as the individual homepage reads.
export const cmsHomePublicationQuery = `{
  "photos": ${cmsPhotosQuery}, "notes": ${cmsHomeStoriesQuery},
  "homepageLayout": ${cmsHomepageLayoutQuery}, "publication": ${cmsPublishedPagesQuery}
}`;

export type HomePublication = {
  photos: CmsPhoto[];
  notes: { stories: CmsStory[]; balconyPlacements: CmsPhotobalconyLayout | null };
  homepageLayout: CmsHomepageLayout | null;
  publication: { pages: CmsPageContent[]; storyCoverIds: string[]; independentCoverIds?: string[] };
};

export function cmsJournalQuery(readPages: boolean) {
  return `{
    "photos": ${cmsPhotosQuery},
    "stories": ${cmsStoriesWithPhotoFields('"id": _id', "", true)},
    "siteSettings": ${cmsSiteSettingsQuery},
    ${cmsPlacementReferences(readPages)}
  }`.replace(/\s*([,:{}])\s*/g, "$1").replace(/\s+/g, " ");
}

export function cmsStoryIndexFields(readPages: boolean, includePhotoUpdates = false) {
  return `"photos": ${cmsVisiblePhotos} {
      "id": _id, ${includePhotoUpdates ? '"updatedAt": _updatedAt, ' : ""}title, "slug": slug.current, "categoryId": category._ref, "category": category->title,
      "src": image.asset->url, "filename": coalesce(sourceFilename, image.asset->originalFilename)
    },
    "siteSettings": *[_type == "siteSettings"] | order((_id == "siteSettings-main") desc, _id asc)[0] {
      "heroPhoto": heroPhoto->{"id": _id}
    },
    ${cmsPlacementReferences(readPages)}`;
}

export function cmsStoryRouteIndexQuery(readPages: boolean) {
  return `{
    "stories": *[${cmsStoryPublicationFilter}] | ${storyOrder} {
      "id": _id, title, "slug": slug.current, independent == true => {independent}, "coverPhoto": coverPhoto->{"id": _id}
    },
    ${cmsStoryIndexFields(readPages)}
  }`;
}

export function cmsStoryDetailQuery(match: "slug" | "id") {
  const target = match === "slug" ? "slug.current" : "_id";
  return `{
    "target": *[${cmsStoryPublicationFilter} && ${target} == $match] | ${storyOrder}[0] {
      "id": _id, "photoIds": array::unique(array::compact([coverPhoto._ref] + coalesce(relatedPhotos[]._ref, [])))
    },
    "siteSettings": ${cmsSiteSettingsQuery}
  }{
    "id": target.id, siteSettings,
    "photos": *[${visiblePhotoFilter} && _id in ^.target.photoIds] | ${photoOrder} ${cmsPhotoProjection},
    "stories": ${cmsStoriesWithPhotoFields('"id": _id', " && coverPhoto._ref in ^.target.photoIds", true)}
  }`;
}

export const cmsPageDraftQuery = `{
  "document": *[_type == "pageContent" && _id == $id][0]
    ${cmsPageContentFields(cmsPagePhotoFields, cmsPagePhotoFields, resolvedCategoryPhotos(cmsPagePhotoFields))},
  "photos": []
}`;

export type CmsPageDraft = { document: CmsPageContent | null; photos: CmsPhoto[] };

// The placement adapter only needs image availability and titles for module
// references. Full image metadata is used by the preview, not the usage pane.
const usagePhotoFields = `${aboutReference}, title, "src": image.asset->url`;
const usagePageFields = cmsPageContentFields(usagePhotoFields, usagePhotoFields, resolvedCategoryPhotos(usagePhotoFields));
const usagePlacements = `"pages": ${publishedPageSelector} ${usagePageFields},
  "home": ${cmsHomePlacementIds},
  "balcony": ${cmsBalconyPlacementIds},
  "settings": *[_type == "siteSettings"] | order((_id == "siteSettings-main") desc, _id asc)[0]{"heroPhoto": heroPhoto->{"id": _id}}`;
export const cmsSinglePhotoUsageQuery = `{
  "stories": *[_type == "story" && references($id)]{title, independent, "coverId": coverPhoto._ref, "ready": ${cmsStoryPublicationFilter}},
  ${usagePlacements}
}{
  ...,
  "photos": *[${visiblePhotoFilter} && (_id == $id || _id in ^.stories[].coverId)]{
    ${usagePhotoFields}, "filename": coalesce(sourceFilename, image.asset->originalFilename)
  }
}`;

export const cmsPlacementQueryFields = `
  "photos": ${cmsPhotosQuery},
  "pages": ${cmsPageContentQuery},
  "home": ${cmsHomepageLayoutQuery},
  "balcony": ${cmsPhotobalconyLayoutQuery},
  "settings": ${cmsSiteSettingsQuery}
`;

export type CmsPlacementSnapshot = {
  photos: CmsPhoto[];
  pages: CmsPageContent[];
  home: CmsHomepageLayout | null;
  balcony: CmsPhotobalconyLayout | null;
  settings: CmsSiteSettings | null;
};
