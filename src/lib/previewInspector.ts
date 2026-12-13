import { isPagePreviewOrigin } from "./pageDraftPreview";

function connect() {
  if (!document.referrer || window.parent === window) return;
  const studio = new URL(document.referrer);
  if (!isPagePreviewOrigin(studio, new URL(location.href))) return;
  let enabled = false;
  window.addEventListener("message", e => {
    if (e.source !== window.parent || e.origin !== studio.origin || e.data?.type !== "studio:inspect") return;
    enabled = e.data.edit === true;
    document.documentElement.toggleAttribute("data-studio-inspect", enabled);
  });
  const style = document.createElement("style");
  style.textContent =
    "[data-studio-inspect] main *:hover:not(:has(:hover)){cursor:crosshair;outline:2px solid #007b69;outline-offset:2px}";
  document.head.appendChild(style);
  document.addEventListener(
    "click",
    e => {
      if (!enabled || !(e.target instanceof Element)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const el = e.target;
      const hasText = !!el.textContent?.trim();
      const img =
        el instanceof HTMLImageElement
          ? el
          : hasText
            ? null
            : el.closest("picture,button,a,figure")?.querySelector("img");
      const hint = el.closest<HTMLElement>("[data-photo]")?.dataset.photo || "";
      const source = [
        hint,
        img?.currentSrc,
        img?.src,
        el.getAttribute("src"),
        getComputedStyle(el).backgroundImage,
      ].join(" ");
      const hash = hasText ? undefined : source.match(/\b[a-f0-9]{40}\b/i)?.[0];
      window.parent.postMessage(
        { type: "studio:pick", hash, text: (el.textContent || "").trim().slice(0, 2000) },
        studio.origin
      );
    },
    true
  );
  window.parent.postMessage({ type: "studio:inspect-ready" }, studio.origin);
}
connect();
