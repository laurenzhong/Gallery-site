type Work = {
  image: HTMLImageElement;
  rail: boolean;
  visible: boolean;
  nearby: boolean;
  active: boolean;
  reveal: () => void;
};

const queue = new Map<HTMLImageElement, Work>();
let viewport: IntersectionObserver | undefined;
let lookAhead: IntersectionObserver | undefined;
let frame = 0;
let idleTimer: number | undefined;
let lastScroll = 0;
let warmed = false;

const IDLE_DELAY_MS = 450;

function afterScroll() {
  lastScroll = performance.now();
  warmed = false;
  schedule();
}

function hasSettled() {
  const remaining = IDLE_DELAY_MS - (performance.now() - lastScroll);
  if (remaining <= 0) return true;
  idleTimer ??= window.setTimeout(() => {
    idleTimer = undefined;
    schedule();
  }, remaining);
  return false;
}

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

    const activePhotos = active.filter(item => !item.rail);
    const start = (item: Work) => {
      item.active = true;
      item.image.fetchPriority = item.visible && !item.rail ? "high" : "low";
      item.reveal();
    };
    if (primary.length) {
      const openSlots = Math.max(0, 2 - activePhotos.length);
      const visibleTransfers = activePhotos.filter(item => item.visible).length;
      // Keep earlier transfers alive. After scrolling settles, free one slot for
      // the current view when earlier photos still occupy most of the queue.
      const reserveSlot = (activePhotos.length === 2 && visibleTransfers === 0) ||
        (openSlots === 0 && activePhotos.length < 4 && visibleTransfers < 2 && hasSettled()) ? 1 : 0;
      primary.slice(0, openSlots + reserveSlot).forEach(start);
    } else if (!active.length && waiting.length) {
      // Keep the visible carousel thumbnails behind the main photographs.
      start(waiting[0]);
    } else if (!active.length && !warmed) {
      const next = items.filter(item => item.nearby).sort((a, b) => distance(a) - distance(b))[0];
      if (!next || !hasSettled()) return;
      // Warm one nearby image after scrolling stops, at low priority.
      warmed = true;
      start(next);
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
    reveal();
    return () => {};
  }
  if (!queue.size) {
    lastScroll = performance.now();
    warmed = false;
    window.addEventListener("scroll", afterScroll, { passive: true });
  }
  viewport ??= observer("visible", "0px");
  lookAhead ??= observer("nearby", "650px 0px");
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
      window.removeEventListener("scroll", afterScroll);
      window.clearTimeout(idleTimer);
      idleTimer = undefined;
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

