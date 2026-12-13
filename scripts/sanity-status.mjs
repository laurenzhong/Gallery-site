import { cmsHomeEntryQuery, sanityReadQueryUrl } from "../src/lib/cmsQueries.ts";
import { usesPublishedPageContent } from "../src/lib/pageContentPages.ts";

// Check the references separately from the resolved cover. The homepage can
// fall back when an explicit reference is hidden or broken.
const photo = `{
  "visible": _type == "photo" && isHidden != true &&
    (!defined(category) || (category->_type == "category" && category->isVisible != false)),
  title, "filename": coalesce(sourceFilename, image.asset->originalFilename),
  "width": coalesce(image.asset->metadata.dimensions.width, dimensions.width),
  "height": coalesce(image.asset->metadata.dimensions.height, dimensions.height),
  "src": select(image.asset->_type == "sanity.imageAsset" => image.asset->url)
}`;
const reference = `{"configured": defined(heroPhoto), "photo": heroPhoto->${photo}}`;

export function sanityStatusUrl({ projectId, dataset, mode }) {
  const readPages = usesPublishedPageContent(mode);
  const page = readPages
    ? `*[_id == "pageContent-home" && _type == "pageContent" && pageKey == "home"][0]${reference}`
    : "null";
  const query = `{
    "categories": count(*[_type == "category"]),
    "photos": count(*[_type == "photo"]),
    "photosWithImages": count(*[_type == "photo" && defined(image.asset)]),
    "stories": count(*[_type == "story"]),
    "siteSettings": count(*[_type == "siteSettings"]),
    "pageLayouts": count(*[_type == "pageLayout"]),
    "siteCopy": count(*[_type == "siteCopy"]),
    "siteHeroCount": count(*[_type == "siteSettings" && defined(heroPhoto._ref)]),
    "heroPhotos": count(*[_type == "photo" && isHero == true]),
    "flagged": *[_type == "photo" && isHero == true][0]${photo},
    "page": ${page},
    "site": *[_type == "siteSettings"] | order((_id == "siteSettings-main") desc, _id asc)[0]${reference},
    "selected": (${cmsHomeEntryQuery(readPages)}).hero
  }`.replace(/\s+/g, " ");
  const url = new URL(sanityReadQueryUrl(projectId, dataset, query));
  // Preserve the published perspective and bypass the CDN for this check.
  url.hostname = url.hostname.replace(".apicdn.sanity.io", ".api.sanity.io");
  return url;
}

export function checkSanityStatus(result, { projectId, dataset, mode }) {
  const { page, site, selected, flagged, ...counts } = result;
  const issues = [];
  const warnings = [];
  const base = `https://cdn.sanity.io/images/${projectId}/${dataset}/`;
  const hasText = value => typeof value === "string" && value.trim().length > 0;
  const validPhoto = value => value?.visible === true && hasText(value.title) && hasText(value.filename) &&
    hasText(value.src) && value.src.startsWith(base) && hasText(value.src.slice(base.length)) &&
    Number.isInteger(value.width) && value.width > 0 && Number.isInteger(value.height) && value.height > 0;

  if (counts.categories < 1) issues.push("No categories found.");
  if (counts.photos < 1) issues.push("No photos found.");
  if (counts.photosWithImages !== counts.photos) {
    issues.push(`Image upload is incomplete: ${counts.photosWithImages}/${counts.photos} photos have images.`);
  }
  if (counts.siteSettings < 1) issues.push("No site settings document found.");
  if (counts.pageLayouts < 2) issues.push(`Expected homepage and Photobalcony page layouts, found ${counts.pageLayouts}.`);
  if (counts.siteCopy < 1) issues.push("No site copy document found.");
  if (counts.heroPhotos !== 1) {
    issues.push(`Expected exactly 1 homepage hero photo, got ${counts.heroPhotos}.`);
  } else if (!validPhoto(flagged)) {
    issues.push("The isHero photo is hidden or incomplete.");
  }

  const usePage = usesPublishedPageContent(mode) && page?.configured;
  const primary = usePage ? page.photo : site?.photo;
  const resolved = validPhoto(primary) && selected?.src === primary.src &&
    selected.width === primary.width && selected.height === primary.height;
  if (!resolved) {
    issues.push(`The ${usePage ? "pageContent-home" : "Site Settings"} hero is hidden, incomplete or could not be resolved.`);
  }
  if (counts.siteHeroCount === 0 && !site?.configured && usePage && resolved) {
    warnings.push("Site Settings has no optional fallback hero. The published pageContent-home hero is valid.");
  } else if (counts.siteHeroCount !== 1) {
    issues.push(`Expected exactly 1 Site Settings hero reference, got ${counts.siteHeroCount}.`);
  } else if (usePage && !validPhoto(site?.photo)) {
    issues.push("The configured Site Settings fallback hero is hidden or incomplete.");
  }
  return { counts, issues, warnings };
}
