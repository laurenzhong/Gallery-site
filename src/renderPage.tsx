import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import type { ReactNode } from "react";
import "@fontsource/poppins/latin-400.css";
import "@fontsource/poppins/latin-500.css";
import "@fontsource/poppins/latin-600.css";
import "@fontsource/poppins/latin-700.css";
import "@fontsource/poppins/latin-800.css";
import "@fontsource/playfair-display/latin-400.css";
import "@fontsource/playfair-display/latin-500.css";
import "@fontsource/playfair-display/latin-600.css";
import "@fontsource/playfair-display/latin-700.css";
import "@fontsource/playfair-display/latin-400-italic.css";
import "@fontsource/playfair-display/latin-500-italic.css";
import "@fontsource/playfair-display/latin-600-italic.css";
import { installSiteNavigation } from "./lib/siteNavigation";
import "./styles/base.css";

// Listen while route-specific code is still loading behind the document menu.
installSiteNavigation();

// When a history entry isn't cached, the browser can restore scroll before the
// async photo list has any height. Keep the fallback local to that entry.
function scrollKey() {
  const key = window.navigation?.currentEntry?.key;
  return key && `gallery:scroll:${key}`;
}

function restoreReadingPosition(root: HTMLElement) {
  window.addEventListener("pagehide", event => {
    const key = scrollKey();
    if (key) {
      try {
        // A frozen page can still be discarded under memory pressure.
        if (window.scrollY) sessionStorage.setItem(key, String(window.scrollY));
        else sessionStorage.removeItem(key);
        return;
      } catch { /* Storage can be blocked in private browsing. */ }
    }
    if (!event.persisted && (window.scrollY || history.state?.galleryScrollY)) {
      history.replaceState({ ...history.state, galleryScrollY: window.scrollY }, "");
    }
  });
  if (document.documentElement.dataset.arrival !== "restore" || location.hash) return;
  const key = scrollKey();
  let top = history.state?.galleryScrollY;
  if (key) {
    try {
      top = Number(sessionStorage.getItem(key)) || top;
      sessionStorage.removeItem(key);
    } catch { /* Fall back to the history entry. */ }
  }
  if (!(top > 0)) return;

  const input = new AbortController();
  const observer = new ResizeObserver(() => {
    if (document.documentElement.scrollHeight < top + innerHeight - 1) return;
    window.scrollTo({ top, behavior: "instant" });
    finish();
  });
  function finish() {
    observer.disconnect();
    input.abort();
    clearTimeout(timeout);
    delete root.dataset.restoring;
  }
  root.dataset.restoring = "";
  const timeout = setTimeout(finish, 8000);
  for (const event of ["wheel", "touchstart", "keydown", "pointerdown", "pagehide"]) {
    window.addEventListener(event, finish, { passive: true, signal: input.signal });
  }
  observer.observe(root);
}

export function renderPage(page: ReactNode) {
  const root = document.getElementById("root")!;
  restoreReadingPosition(root);
  // The page title may have already appeared in the static document.
  if (root.firstElementChild) root.dataset.prerendered = "";
  createRoot(root).render(
    <StrictMode>
      {page}
      <Analytics />
      <SpeedInsights />
    </StrictMode>,
  );
}
