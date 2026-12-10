import { renderPage } from "./renderPage";
import App from "./App";
import "./styles/global.css";
import { retryApiPhoto, retryPublishedPrint } from "./lib/printFallback";
import { referringStoryUrl } from "./lib/routes";

document.addEventListener("error", retryApiPhoto, true);
document.addEventListener("error", retryPublishedPrint, true);

const archiveDocument = window.__archiveDocument;
const balconyDocument = window.__balconyDocument;
if (archiveDocument && location.pathname.replace(/\/$/, "") === "/archive") {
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
