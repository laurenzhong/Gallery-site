let observer: IntersectionObserver | undefined;

// Ref callback shared by section headings and captions. Leave the first viewport
// and restored history positions alone, including when React replaces server HTML.
export function revealOnScroll(element: HTMLElement | null) {
  if (!element || !window.IntersectionObserver) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (reduced.matches) return;

  observer ??= new IntersectionObserver((entries, active) => {
    for (const entry of entries) {
      const target = entry.target;
      if (!entry.isIntersecting && entry.boundingClientRect.top > 0 && !target.closest("[data-restoring]")) {
        target.setAttribute("data-reveal", "pending");
        continue;
      }
      active.unobserve(target);
      if (!reduced.matches && target.getAttribute("data-reveal") === "pending" && entry.isIntersecting && !target.matches(":focus-within")) {
        target.setAttribute("data-reveal", "shown");
        const clear = () => {
          target.removeAttribute("data-reveal");
          target.removeEventListener("animationend", clear);
          target.removeEventListener("animationcancel", clear);
        };
        target.addEventListener("animationend", clear);
        target.addEventListener("animationcancel", clear);
      }
    }
  }, { rootMargin: "0px 0px 16px" });
  observer.observe(element);
  return () => observer?.unobserve(element);
}
