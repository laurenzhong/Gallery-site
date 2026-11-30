/// <reference types="vite/client" />

declare const __ARCHIVE_CAPTURE_DATES__: Readonly<Record<string, string | undefined>>;
declare const __LAST_UPDATE__: string;

interface Window {
  __archiveDocument?: import("./lib/galleryContent").CatalogDocuments;
  __photographyEntry?: import("./lib/cmsQueries").HomeEntry & { mirror?: { src: string; srcset: string } };
  __galleryEntryCover?: { src: string; lqip: string };
  __galleryBalconyPages?: Promise<import("./lib/sanity").PublishedPages | undefined>;
  __galleryHomeEntry?: { readPages: boolean; request: Promise<import("./lib/cmsQueries").HomeEntry | undefined> };
}
