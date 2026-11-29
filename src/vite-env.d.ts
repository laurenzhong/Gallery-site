/// <reference types="vite/client" />

declare const __ARCHIVE_CAPTURE_DATES__: Readonly<Record<string, string | undefined>>;
declare const __LAST_UPDATE__: string;

interface Window {
  __galleryHomeEntry?: { readPages: boolean; request: Promise<import("./lib/cmsQueries").HomeEntry | undefined> };
}
