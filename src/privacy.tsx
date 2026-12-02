import { renderPage } from "./renderPage";
import { PrivacyNotice } from "./components/PrivacyNotice";
import { privacyLanguage } from "./lib/privacyLanguage";

const printed = document.querySelector<HTMLElement>("[data-privacy-language]");
const language = privacyLanguage(new URLSearchParams(location.search), navigator.language);
if (printed?.dataset.privacyLanguage === language) {
  // Native links work before the bundle arrives. Mount the usual analytics without repainting the notice.
  renderPage(null);
} else {
  printed?.remove();
  renderPage(<PrivacyNotice />);
}
