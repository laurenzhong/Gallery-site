import type { Photo } from "../data/photos";
import type { PhotoStory } from "../data/stories";

export function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}-]+/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function filenameSlug(filename: string) {
  const baseName = filename.replace(/\.[^.]+$/, "");
  return slugify(baseName) || encodeURIComponent(baseName.toLowerCase());
}

type PhotoRoute = Pick<Photo, "filename" | "slug"> & Partial<Pick<Photo, "id">>;

function importedPhotoSlug(photo: PhotoRoute) {
  if (!photo.id || !/^photo-import-(?:image-[a-f0-9]{40}-\d+x\d+-[a-z0-9]+|file-[a-f0-9]{40}-[a-z0-9]+(?:-album-[a-f0-9]{16})?)(?:-\d+)?$/.test(photo.id)) return;
  // Compact snapshots may only contain the document ID and filename. Keep
  // that link unique and accept it when the full record becomes available.
  return photo.slug && /^[\p{L}\p{N}_-]+$/u.test(photo.slug) ? photo.slug : photo.id;
}

export function photoSlug(photo: PhotoRoute) {
  return importedPhotoSlug(photo) ?? filenameSlug(photo.filename);
}

export function photoPath(photo: PhotoRoute) {
  return `/photos/${photoSlug(photo)}`;
}

export function referringStoryUrl() {
  if (!document.referrer) return;
  const url = new URL(document.referrer);
  return url.origin === window.location.origin && /^\/stories\/[^/]+\/?$/.test(url.pathname) ? url : undefined;
}

function isString(value: string | undefined): value is string {
  return typeof value === "string";
}

function comparableSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[_\s]+/g, "-")
    .replace(/-[0-9a-f]{6,12}$/i, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function matchesPhotoSlug(photo: PhotoRoute, routeSlug: string) {
  const imported = importedPhotoSlug(photo);
  if (imported) return routeSlug === imported || routeSlug === photo.id;
  const normalizedRoute = comparableSlug(routeSlug);
  const candidates = [photo.slug, filenameSlug(photo.filename), photo.filename].filter(isString);

  return candidates.some((candidate) => comparableSlug(candidate) === normalizedRoute);
}

export function storySlug(story: Pick<PhotoStory, "title" | "slug">, fallback = "story") {
  return story.slug || slugify(story.title) || fallback;
}

export function storyPath(story: Pick<PhotoStory, "title" | "slug">, fallback?: string) {
  return `/stories/${storySlug(story, fallback)}`;
}

export function matchesStorySlug(
  story: Pick<PhotoStory, "title" | "slug">,
  routeSlug: string,
  fallbackPhoto?: Pick<Photo, "filename" | "slug">,
) {
  const normalizedRoute = comparableSlug(routeSlug);
  const candidates = [
    story.slug,
    storySlug(story, fallbackPhoto ? photoSlug(fallbackPhoto) : undefined),
    fallbackPhoto ? photoSlug(fallbackPhoto) : undefined,
    fallbackPhoto ? filenameSlug(fallbackPhoto.filename) : undefined,
    fallbackPhoto?.filename,
  ].filter(isString);

  return candidates.some((candidate) => comparableSlug(candidate) === normalizedRoute);
}

export function findPublishedStory(photos: Photo[], stories: Record<string, PhotoStory[]>, slug: string) {
  for (const [filename, entries] of Object.entries(stories)) {
    const photo = photos.find(item => item.filename === filename);
    if (!photo) continue;
    const story = entries.find(item => matchesStorySlug(item, slug, photo));
    if (story) return { photo, story };
  }
}

const knownPagePaths = new Set([
  "/",
  "/photography",
  "/photobalcony",
  "/archive",
  "/yearbook",
  "/exhibition",
  "/exhibitions",
  "/light-clock",
  "/journal",
  "/about",
  "/map",
  "/field-notes",
  "/map/route",
  "/photostory",
  "/experiments",
  "/footer-preview",
  "/privacy",
]);

export function isKnownPagePath(pathname: string) {
  return knownPagePaths.has(pathname) || pathname.startsWith("/experiments/");
}
