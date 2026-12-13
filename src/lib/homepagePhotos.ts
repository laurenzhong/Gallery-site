type Work = {
  image: HTMLImageElement;
  rail: boolean;
  strip: Element | null;
  visible: boolean;
  nearby: boolean;
  active: boolean;
  visibleSince: number;
  reveal: () => void;
};

const queue = new Map<HTMLImageElement, Work>();
let viewport: IntersectionObserver | undefined;
let lookAhead: IntersectionObserver | undefined;
let frame = 0;
let idleTimer: number | undefined;
let settleTimer = 0;
let dwellTimer = 0;
let lastScroll = 0;
let hasScrolled = false;
let warmed = false;

const IDLE_DELAY_MS = 450;
const SCROLL_ACTIVE_MS = 160;
const SCROLL_DWELL_MS = 220;

function afterScroll() {
  hasScrolled = true;
  lastScroll = performance.now();
  warmed = false;
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    schedule();
  }, SCROLL_ACTIVE_MS);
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

function orderVisiblePhotos(items: Work[], center: number) {
  const waiting = items.filter(item => item.visible && !item.active).map(item => {
    const rect = item.image.getBoundingClientRect();
    // A visible exhibition cover can be the largest picture on a phone.
    // Share the first two slots with the cards instead of racing all three.
    const cover = item.image.hasAttribute("data-exhibition-cover");
    return { item, rect, cover, distance: Math.max(0, rect.top - center, center - rect.bottom) };
  }).sort((a, b) => Number(b.cover) - Number(a.cover) || a.distance - b.distance);
  const stripPositions = new Map<Element, number[]>();

  waiting.forEach(({ item }, index) => {
    if (!item.strip) return;
    const positions = stripPositions.get(item.strip);
    if (positions) positions.push(index);
    else stripPositions.set(item.strip, [index]);
  });

  // Keep each strip's places in the vertical order and rank only its own photos.
  for (const [strip, positions] of stripPositions) {
    if (positions.length < 2) continue;
    const bounds = strip.getBoundingClientRect();
    const left = Math.max(0, bounds.left);
    const right = Math.min(innerWidth, bounds.right);
    const top = Math.max(0, bounds.top);
    const bottom = Math.min(innerHeight, bounds.bottom);
    const stripCenter = (left + right) / 2;
    const ranked = positions.map(index => {
      const candidate = waiting[index];
      const { rect } = candidate;
      const width = Math.max(0, Math.min(right, rect.right) - Math.max(left, rect.left));
      const height = Math.max(0, Math.min(bottom, rect.bottom) - Math.max(top, rect.top));
      return {
        candidate,
        visibleShare: width * height / (rect.width * rect.height || 1),
        horizontalDistance: Math.abs((rect.left + rect.right) / 2 - stripCenter),
      };
    }).sort((a, b) => b.visibleShare - a.visibleShare || a.horizontalDistance - b.horizontalDistance);

    positions.forEach((index, rank) => { waiting[index] = ranked[rank].candidate; });
  }

  return waiting.map(({ item }) => item);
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
    const now = performance.now();
    const scrolling = hasScrolled && now - lastScroll < SCROLL_ACTIVE_MS;
    // A photo that only flashes through the viewport during a fast scroll should
    // not take a transfer slot from the photograph the reader stops on.
    const ready = (item: Work) => !scrolling || now - item.visibleSince >= SCROLL_DWELL_MS;
    const waiting = orderVisiblePhotos(items, center).filter(ready);
    if (scrolling && !dwellTimer) {
      const pending = items
        .filter(item => item.visible && !item.active && item.visibleSince && now - item.visibleSince < SCROLL_DWELL_MS)
        .sort((a, b) => a.visibleSince - b.visibleSince)[0];
      if (pending) {
        dwellTimer = window.setTimeout(() => {
          dwellTimer = 0;
          schedule();
        }, Math.max(16, SCROLL_DWELL_MS - (now - pending.visibleSince)));
      }
    }
    const primary = waiting.filter(item => !item.rail);
    const active = items.filter(item => item.active);

    const activePhotos = active.filter(item => !item.rail);
    const visibleTransfers = activePhotos.filter(item => item.visible).length;
    const start = (item: Work) => {
      item.active = true;
      item.image.fetchPriority = item.visible && !item.rail ? "high" : "low";
      item.reveal();
    };
    if (primary.length) {
      const openSlots = Math.max(0, 2 - activePhotos.length);
      // Keep earlier transfers alive. After scrolling settles, free one slot for
      // the current view when earlier photos still occupy most of the queue.
      const reserveSlot = (activePhotos.length === 2 && visibleTransfers === 0) ||
        (openSlots === 0 && activePhotos.length < 4 && visibleTransfers < 2 && hasSettled()) ? 1 : 0;
      primary.slice(0, openSlots + reserveSlot).forEach(start);
    }
    if (waiting.length) {
      if (!primary.length && !visibleTransfers) {
        // Visible main photos go first. Offscreen transfers can finish while
        // up to two visible gallery thumbnails load at low priority.
        const railSlots = Math.max(0, 2 - (active.length - activePhotos.length));
        waiting.filter(item => item.rail).slice(0, railSlots).forEach(start);
      }
    } else if (!active.length && !warmed) {
      const next = items.filter(item => item.nearby).sort((a, b) => distance(a) - distance(b))[0];
      if (!next || !hasSettled()) return;
      // Wait for reading intent before fetching a large, still offscreen
      // square crop. Visible photos always go through the queue above.
      if (!hasScrolled && (next.strip?.classList.contains("gallery-rail--square") ||
        next.image.hasAttribute("data-exhibition-cover"))) return;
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
        if (field === "visible") {
          if (entry.isIntersecting && !item.visible) item.visibleSince = performance.now();
          if (!entry.isIntersecting) item.visibleSince = 0;
        }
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
    hasScrolled = false;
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
      window.clearTimeout(settleTimer);
      window.clearTimeout(dwellTimer);
      idleTimer = undefined;
      settleTimer = 0;
      dwellTimer = 0;
    }
    schedule();
  };
  // Fallback handlers may synchronously replace the candidate on error.
  const done = (event: Event) => {
    if (!event.cancelBubble && queue.get(image)?.active) cleanup();
  };
  queue.set(image, {
    image, rail, strip: rail ? null : image.closest(".gallery-rail"),
    active: image.hasAttribute("src"), visible: false, nearby: false, visibleSince: 0, reveal,
  });
  image.addEventListener("load", done);
  image.addEventListener("error", done);
  viewport.observe(image);
  lookAhead.observe(image);
  return cleanup;
}

