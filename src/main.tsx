import { renderPage } from "./renderPage";
import App from "./App";
import "./styles/global.css";

const archiveDocument = window.__archiveDocument;
if (archiveDocument && location.pathname.replace(/\/$/, "") === "/archive") {
  Promise.all([import("./components/YearArchiveExperiment"), import("./lib/yearArchive"), import("./lib/galleryContent")])
    .then(([{ default: View }, { prepareArchive }, { adaptCatalog }]) => {
      const content = adaptCatalog("archive", archiveDocument, prepareArchive);
      renderPage(<App initialArchive={{ content, View }} />);
    }).catch(() => renderPage(<App />));
} else {
  renderPage(<App />);
}
