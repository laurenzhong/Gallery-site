import { renderPage } from "./renderPage";
import App from "./App";
import "./styles/global.css";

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
} else {
  renderPage(<App />);
}
