// Ref callback shared by section headings and captions. Leave the first viewport
// and restored history positions alone, including when React replaces server HTML.
export const revealOnScroll = createScrollReveal({ rootMargin: "0px 0px 16px" });

// Wait for short captions and numbers to be readable, even after a small scroll.
export const revealDetailOnScroll = createScrollReveal({ threshold: 0.35 });

export function createScrollReveal({ threshold = 0, rootMargin = "0px" }: { threshold?: number; rootMargin?: string }) {
  let observer: IntersectionObserver | undefined;

  function reveal(entries: IntersectionObserverEntry[], active: IntersectionObserver) {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const entry of entries) {
      const target = entry.target;
      const visible = entry.isIntersecting && entry.intersectionRatio >= threshold;
      if (!visible && entry.boundingClientRect.top > 0 && !target.closest("[data-restoring]")) {
        target.setAttribute("data-reveal", "pending");
        continue;
      }
      active.unobserve(target);
      if (!reduced && target.getAttribute("data-reveal") === "pending" && visible && !target.matches(":focus-within")) {
        target.setAttribute("data-reveal", "shown");
        const clear = (event: Event) => {
          if (event.target !== target) return;
          target.removeAttribute("data-reveal");
          target.removeEventListener("animationend", clear);
          target.removeEventListener("animationcancel", clear);
        };
        target.addEventListener("animationend", clear);
        target.addEventListener("animationcancel", clear);
      }
    }
  }

  return (element: HTMLElement | null) => {
    if (!element || !window.IntersectionObserver || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    observer ??= new IntersectionObserver(reveal, { threshold, rootMargin });
    observer.observe(element);
    return () => observer?.unobserve(element);
  };
}
