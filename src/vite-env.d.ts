/// <reference types="vite/client" />

declare const __ARCHIVE_CAPTURE_DATES__: Readonly<Record<string, string | undefined>>;
declare const __LAST_UPDATE__: string;

interface Window {
  __homepageStartedPhotos?: Set<string>;
  __releaseHomepagePhotos?: () => Set<string>;
  __galleryHomePublication?: Promise<import("./lib/cmsQueries").HomePublication | undefined>;
  __readingDocument?: import("./lib/galleryContent").CmsGalleryDocuments;
  __balconyDocument?: { pages: import("./lib/sanity").PublishedPages; mirror?: import("./lib/imageUrl").CoverMirror; galleryMirrors?: import("./lib/imageUrl").CoverMirror[] };
  __archiveDocument?: import("./lib/galleryContent").CatalogDocuments;
  __photographyEntry?: import("./lib/cmsQueries").HomeEntry & {
    sections?: import("./lib/homepageLayout").HomepageContentSection[];
    formats?: Record<string, import("./lib/publishedPrints").HomePrint[]>;
    mirror?: { src: string; srcset: string };
    desktopMirror?: { src: string; srcset: string };
  };
  __galleryBalconyPages?: Promise<import("./lib/sanity").PublishedPages | undefined>;
  __galleryHomeEntry?: { readPages: boolean; request: Promise<import("./lib/cmsQueries").HomeEntry | undefined> };
}
