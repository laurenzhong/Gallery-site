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

// Keep old incoming links. A stored group can also disambiguate two CMS
// documents sharing a historical URL, without changing its canonical path.
export function photoRouteIndex(photos: PhotoRoute[], slug: string, preferredId?: string) {
  if (preferredId) {
    const preferred = photos.findIndex(photo => photo.id === preferredId && matchesPhotoSlug(photo, slug));
    if (preferred >= 0) return preferred;
  }
  const exact = photos.findIndex(photo => photoSlug(photo) === slug);
  if (exact >= 0) return exact;
  const alias = photos.findIndex(photo => photo.slug === slug || importedPhotoSlug(photo) && photo.id === slug);
  return alias >= 0 ? alias : photos.findIndex(photo => matchesPhotoSlug(photo, slug));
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

type PhotoKey = Pick<Photo, "filename" | "id">;

// Only legacy files are keyed by filename. Resolve these against the full
// catalogue, never by taking the first of two same-name photographs.
export function photoIndex<T extends PhotoKey>(photos: readonly T[]) {
  const ids = new Map(photos.map(photo => [photo.id, photo]));
  const filenames = new Map<string, T | undefined>();
  for (const photo of ids.values()) {
    filenames.set(photo.filename, filenames.has(photo.filename) ? undefined : photo);
  }
  return (key: string) => ids.get(key) ?? filenames.get(key);
}

export function photoRecordsById<T>(photos: readonly PhotoKey[], records: Record<string, T>) {
  const lookup = photoIndex(photos);
  const byId: Record<string, T> = Object.create(null);
  for (const [key, value] of Object.entries(records)) {
    const photo = lookup(key);
    if (photo && (key === photo.id || !Object.hasOwn(byId, photo.id))) byId[photo.id] = value;
  }
  return byId;
}

// Canonical story links take priority over legacy filename and title aliases.
export function matchStoryEntry<T extends { photo: PhotoRoute; story: Pick<PhotoStory, "title" | "slug"> }>(entries: T[], slug: string) {
  const exact = entries.find(({ story }) => story.slug === slug) ?? entries.find(({ photo }) => photo.id === slug);
  if (exact) return exact;
  let result: T | undefined;
  for (const entry of entries) {
    if (!matchesStorySlug(entry.story, slug, entry.photo)) continue;
    if (result && result.photo.id !== entry.photo.id) return;
    result ??= entry;
  }
  return result;
}

export function findPublishedStory(photos: Photo[], stories: Record<string, PhotoStory[]>, slug: string) {
  const lookup = photoIndex(photos);
  const entries = Object.entries(stories).flatMap(([key, items]) => {
    const photo = lookup(key);
    return photo ? items.map(story => ({ story, photo })) : [];
  });
  return matchStoryEntry(entries, slug);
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
