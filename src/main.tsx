import { renderPage } from "./renderPage";
import App from "./App";
import "./styles/global.css";
import "./styles/motion.css";
import { referringStoryUrl } from "./lib/routes";
import { migratedStoryUrl } from "./lib/routeStoryLinks";

if (window.parent !== window && new URLSearchParams(location.search).get("page-draft") === "1") {
  void import("./lib/previewInspector").catch(() => {});
}
const storyUrl = migratedStoryUrl(new URL(location.href));
if (storyUrl) history.replaceState(history.state, "", storyUrl);

// Start code that would otherwise wait behind the first catalogue query.
if (/^\/field-notes\/?$/.test(location.pathname)) {
  void import("./components/fieldReader/FieldReader").catch(() => {});
} else if (/^\/stories\/[^/]+\/?$/.test(location.pathname) && !window.__storyDocument) {
  void import("./components/StoryDetail").catch(() => {});
}

// Preserve bookmarks and saved filters when entering the merged archive.
if (/^\/(colors|contact-sheet)\/?$/.test(location.pathname)) {
  const url = new URL(location.href);
  if (url.pathname.startsWith("/colors")) url.searchParams.set("view", "colour");
  else url.searchParams.set("layout", "sheet");
  url.pathname = "/archive";
  history.replaceState(history.state, "", url);
}

const archiveDocument = window.__archiveDocument;
const balconyDocument = window.__balconyDocument;
if (/^\/yearbook\/?$/.test(location.pathname)) {
  // Mount the book with the page shell, without a separate lazy route commit.
  import("./components/explore/Explore").then(({ default: View }) => {
    renderPage(<App initialExplore={View} />);
  }).catch(() => renderPage(<App />));
} else if (archiveDocument && location.pathname.replace(/\/$/, "") === "/archive") {
  Promise.all([import("./components/YearArchiveExperiment"), import("./lib/yearArchive"), import("./lib/galleryContent")])
    .then(([{ default: View }, { prepareArchive }, { adaptCatalog }]) => {
      const content = adaptCatalog("archive", archiveDocument, prepareArchive);
      renderPage(<App initialArchive={{ content, View }} />);
    }).catch(() => renderPage(<App />));
} else if (balconyDocument && location.pathname.replace(/\/$/, "") === "/photobalcony") {
  window.__galleryBalconyPages = Promise.resolve(balconyDocument.pages);
  import("./components/BalconyView").then(({ BalconyView }) => {
    const frame = document.querySelector<HTMLImageElement>(".balcony-first-frame");
    const src = frame?.closest<HTMLElement>(".balcony-hero")?.dataset.balconyPhoto;
    const image = frame?.parentElement?.querySelector("source")?.getAttribute("srcset");
    const firstFrame = src && image ? { src, image } : undefined;
    renderPage(<App initialBalcony={{ ...balconyDocument, firstFrame, View: BalconyView }} />);
  }).catch(() => renderPage(<App />));
} else if (location.pathname.startsWith("/photos/") && referringStoryUrl()) {
  // Start the return view alongside the photo's normal CMS read. A subsequent
  // import can reuse this module, including after the connection drops.
  void import("./components/StoryDetail").catch(() => {});
  renderPage(<App />);
} else if (window.__readingDocument || window.__storyDocument) {
  const views = location.pathname.replace(/\/$/, "") === "/journal"
    ? import("./components/Journal").then(({ Journal }) => ({ Journal }))
    : import("./components/StoryDetail").then(({ StoryDetail }) => ({ StoryDetail }));
  views.then(readingViews => renderPage(<App readingViews={readingViews} />)).catch(() => renderPage(<App />));
} else if (document.getElementById("root")?.hasAttribute("data-atlas-entry") && location.pathname.replace(/\/$/, "") === "/map") {
  import("./components/MapHubDemo").then(({ MapHubDemo }) => {
    const menuOpen = document.querySelector<HTMLDetailsElement>("#site-document-menu")?.open ?? false;
    renderPage(<App initialMap={{ View: MapHubDemo, menuOpen }} />);
  }).catch(() => {
    const status = document.querySelector(".atlas-main [role='status']");
    const retry = document.createElement("a");
    retry.href = location.href;
    retry.textContent = "Reload map";
    status?.replaceChildren("The interactive map could not be loaded. ", retry);
  });
} else {
  window.__homepageStartedPhotos = window.__releaseHomepagePhotos?.();
  renderPage(<App />);
}
