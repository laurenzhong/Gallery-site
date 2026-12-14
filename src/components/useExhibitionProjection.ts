import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

function fraction(value: number) {
  return Math.max(0, Math.min(1, value));
}

function frameAtCenter(frames: DOMRect[], height: number, requested: number) {
  const distances = frames.map(rect => Math.abs((rect.top + rect.bottom - height) / 2));
  const best = Math.min(...distances);
  // A diptych shares a vertical center. Keep the explicitly selected half
  // when a jump between the two photos doesn't actually scroll the page.
  if (distances[requested - 1] <= best + 4) return requested;
  const last = frames.length - 1;
  const nearest = distances.indexOf(best);
  if (nearest === last - 1 && frames[last].bottom <= height && distances[last] <= best + 4) return last + 1;
  return nearest + 1;
}

export function useExhibitionProjection(selection: readonly unknown[], lightboxOpen: boolean) {
  const count = selection.length;
  const viewRef = useRef<HTMLDivElement>(null);
  const navigate = useRef<((index: number) => void) | null>(null);
  const [current, setCurrent] = useState(0);
  const [immersive, setImmersive] = useState(false);
  const jump = useCallback((index: number) => navigate.current?.(index), []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    const opening = view?.querySelector<HTMLElement>(".qt-opening");
    if (!view || !opening) return;
    const progress = view.querySelector<HTMLProgressElement>(".qt-meter progress");
    const figures = Array.from(view.querySelectorAll<HTMLElement>(".wall figure"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let requested = 0;
    let previous = -1;
    let raf = 0;

    const draw = () => {
      raf = 0;
      const height = window.innerHeight;
      const start = opening.getBoundingClientRect();
      const frames = figures.map(figure => figure.getBoundingClientRect());
      // A short opening can expose the first photo before the viewer scrolls.
      const reading = start.top <= 0 && start.bottom <= height * 0.55;
      const index = reading && frames.length ? frameAtCenter(frames, height, requested) : 0;
      if (previous !== index) {
        previous = index;
        setCurrent(index);
      }
      if (progress) {
        const distance = Math.max(...frames.map(frame => frame.bottom)) - start.top - height;
        progress.value = frames.length ? fraction(-start.top / Math.max(1, distance)) : 0;
      }
      if (!reduced.matches && start.bottom > 0) {
        opening.style.setProperty("--opening-y", Math.min(60, Math.max(0, -start.top * 0.12)) + "px");
      }
      // Reuse the measurements above for both the one-time reveal and parallax.
      frames.forEach((rect, i) => {
        if (rect.bottom < 0 || rect.top > height * 0.96) return;
        const figure = figures[i];
        if (!figure.classList.contains("arrived")) figure.classList.add("arrived");
        if (reduced.matches) return;
        const t = fraction((height - rect.top) / (rect.height + height));
        figure.style.setProperty("--zoom", (1.04 - t * 0.035).toFixed(4));
        figure.style.setProperty("--drift", ((t - 0.5) * 15).toFixed(2) + "px");
      });
    };
    function queue() {
      if (!raf) raf = window.requestAnimationFrame(draw);
    }
    navigate.current = index => {
      if (index !== 0 && !figures[index - 1]) return;
      requested = index;
      const behavior = reduced.matches ? "instant" : "smooth";
      if (index === 0) window.scrollTo({ top: 0, behavior });
      else figures[index - 1].scrollIntoView({ block: "center", behavior });
      queue();
    };

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    observer?.observe(view);
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    window.addEventListener("pageshow", queue);
    reduced.addEventListener?.("change", queue);
    draw();
    return () => {
      navigate.current = null;
      observer?.disconnect();
      window.removeEventListener("scroll", queue);
      window.removeEventListener("resize", queue);
      window.removeEventListener("pageshow", queue);
      reduced.removeEventListener?.("change", queue);
      window.cancelAnimationFrame(raf);
    };
  }, [selection]);

  useEffect(() => {
    if (lightboxOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Escape") return;
      if (event.target instanceof Element && event.target.closest("input, select, textarea, dialog, details, [contenteditable], [role=slider]")) return;
      if (document.querySelector('body.menu-is-open, details[open], dialog[open], [aria-modal="true"]')) return;
      if (event.key === "Escape") {
        setImmersive(false);
        return;
      }
      event.preventDefault();
      jump(Math.max(0, Math.min(count, current + (event.key === "ArrowRight" ? 1 : -1))));
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [count, current, jump, lightboxOpen]);

  function toggleImmersive() {
    setImmersive(!immersive);
    if (!immersive && current === 0) jump(1);
  }

  return { viewRef, current, immersive, jump, toggleImmersive };
}
