type Work = {
  image: HTMLImageElement;
  rail: boolean;
  visible: boolean;
  nearby: boolean;
  active: boolean;
  reveal: (load: boolean) => void;
};

const queue = new Map<HTMLImageElement, Work>();
let viewport: IntersectionObserver | undefined;
let lookAhead: IntersectionObserver | undefined;
let frame = 0;

function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const items = [...queue.values()];
    const center = innerHeight / 2;
    const distance = ({ image }: Work) => {
      const rect = image.getBoundingClientRect();
      return Math.max(0, rect.top - center, center - rect.bottom);
    };
    const waiting = items.filter(item => item.visible && !item.active).sort((a, b) => distance(a) - distance(b));
    const primary = waiting.filter(item => !item.rail);
    const active = items.filter(item => item.active);

    // When a visitor scrolls past a slow transfer, let the visible photo use its slot.
    for (const item of active) {
      if (primary.length && !item.nearby) {
        item.active = false;
        item.reveal(false);
      }
    }
    const mainCount = active.filter(item => item.active && !item.rail).length;
    const start = (item: Work) => {
      item.active = true;
      item.image.fetchPriority = item.visible && !item.rail ? "high" : "low";
      item.reveal(true);
    };
    if (primary.length) {
      primary.slice(0, Math.max(0, 2 - mainCount)).forEach(start);
    } else if (!mainCount && !active.some(item => item.active)) {
      // A thumbnail can wait until active photos finish. Use idle time to look one image ahead.
      const next = waiting[0] ?? items.filter(item => !item.rail && !item.active && item.nearby)
        .sort((a, b) => distance(a) - distance(b))[0];
      if (next) start(next);
    }
  });
}

function observer(field: "visible" | "nearby", margin: string) {
  return new IntersectionObserver(entries => {
    for (const entry of entries) {
      const item = queue.get(entry.target as HTMLImageElement);
      if (item) {
        item[field] = entry.isIntersecting;
        if (field === "visible" && item.active && !item.rail) item.image.fetchPriority = item.visible ? "high" : "low";
      }
    }
    schedule();
  }, { rootMargin: margin });
}

export function watchHomepagePhoto(image: HTMLImageElement, rail: boolean, reveal: Work["reveal"]) {
  if (!("IntersectionObserver" in window)) {
    reveal(true);
    return () => {};
  }
  viewport ??= observer("visible", "0px");
  lookAhead ??= observer("nearby", "200px 0px");
  const cleanup = () => {
    viewport?.unobserve(image);
    lookAhead?.unobserve(image);
    queue.delete(image);
    image.removeEventListener("load", done);
    image.removeEventListener("error", done);
    if (!queue.size) {
      viewport?.disconnect();
      lookAhead?.disconnect();
      viewport = lookAhead = undefined;
    }
    schedule();
  };
  // Fallback handlers may synchronously replace the candidate on error.
  const done = (event: Event) => {
    if (!event.cancelBubble && queue.get(image)?.active) cleanup();
  };
  queue.set(image, { image, rail, active: image.hasAttribute("src"), visible: false, nearby: false, reveal });
  image.addEventListener("load", done);
  image.addEventListener("error", done);
  viewport.observe(image);
  lookAhead.observe(image);
  return cleanup;
}

