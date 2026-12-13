type Work = {
  image: HTMLImageElement;
  rail: boolean;
  strip: Element | null;
  visible: boolean;
  inColumn: boolean;
  active: boolean;
  visibleSince: number;
  idleStartedAt?: number;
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
let lastIdleMs: number | undefined;
let lastIdleEnd = 0;
let fastPhotos = 0;
let lastInput = 0;
let pointerDown = false;
let cover: HTMLImageElement | null = null;

const IDLE_DELAY_MS = 450;
const SCROLL_ACTIVE_MS = 160;
const SCROLL_DWELL_MS = 220;

function afterScroll() {
  hasScrolled = true;
  lastScroll = performance.now();
  lastIdleMs = undefined;
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => {
    settleTimer = 0;
    schedule();
  }, SCROLL_ACTIVE_MS);
  schedule();
}

// Hold speculative work during input without applying the fast-scroll delay
// to a visible image selected by a tap or a key.
const inputs = ["pointerdown", "pointerup", "pointercancel", "keydown", "wheel", "blur"];
function onInput(event: Event) {
  if (event.type === "pointerdown") pointerDown = true;
  if (event.type === "pointerup" || event.type === "pointercancel" || (event.type === "blur" && event.target === window)) {
    pointerDown = false;
  }
  lastInput = performance.now();
  schedule();
}

function hasSettled(since = lastScroll) {
  const remaining = IDLE_DELAY_MS - (performance.now() - since);
  if (remaining <= 0) return true;
  idleTimer ??= window.setTimeout(() => {
    idleTimer = undefined;
    schedule();
  }, remaining);
  return false;
}

type Connection = EventTarget & { saveData?: boolean; effectiveType?: string; downlink?: number };

function connection() {
  return (navigator as Navigator & { connection?: Connection }).connection;
}

function onConnectionChange() {
  fastPhotos = 0;
  schedule();
}

function idleScreens() {
  if (pointerDown || document.hidden || !navigator.onLine || (cover && !cover.complete)) return 0;
  const link = connection();
  const mbps = link?.downlink;
  if (link?.saveData || link?.effectiveType === "slow-2g" || link?.effectiveType === "2g" ||
    (mbps !== undefined && mbps <= 0.5)) return 0;
  if (link?.effectiveType === "3g") return lastIdleMs === undefined ? 1 : 0;
  // Test a weak estimate against the first real transfer. Without a network
  // estimate, a slow photo still stops the queue until the visitor scrolls.
  const slowTransferMs = mbps !== undefined && mbps <= 2 ? 550 : 1200;
  if (lastIdleMs !== undefined && lastIdleMs >= slowTransferMs) return 0;
  if ((mbps ?? 0) >= 8 || fastPhotos >= 2) return Infinity;
  return (mbps ?? 0) >= 6 ? 3 : 2;
}

function nextIdlePhoto(items: Work[]) {
  const screens = idleScreens();
  if (!screens || !hasSettled(Math.max(lastScroll, lastInput))) return;
  let next: Work | undefined;
  let nearest = innerHeight * (1 + screens);
  for (const item of items) {
    if (!item.inColumn || item.visible) continue;
    const { top } = item.image.getBoundingClientRect();
    if (top >= innerHeight && top < nearest) {
      nearest = top;
      next = item;
    }
  }
  // Space out distant requests so a fast cache cannot rush through the
  // entire gallery while the visitor is still deciding where to go.
  if (next && nearest >= 3 * innerHeight && !hasSettled(lastIdleEnd)) return;
  return next;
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
    // An offscreen prefetch may finish, but it must not consume either of
    // the visible photo slots after a jump.
    const active = items.filter(item => item.active && (item.idleStartedAt === undefined || item.visible));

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
    } else if (lookAhead && !scrolling && !items.some(item => item.active)) {
      // Only one speculative transfer at a time. Its completion schedules
      // another pass, where any newly visible photo gets first choice.
      const next = nextIdlePhoto(items);
      if (!next) return;
      next.idleStartedAt = now;
      start(next);
    }
  });
}

function observer(field: "visible" | "inColumn", root: Element | null = null) {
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
  }, { root });
}

export function watchHomepagePhoto(image: HTMLImageElement, rail: boolean, reveal: Work["reveal"], { prefetch = true } = {}) {
  if (!("IntersectionObserver" in window)) {
    reveal();
    return () => {};
  }
  if (!queue.size) {
    lastScroll = performance.now();
    hasScrolled = false;
    lastIdleMs = undefined;
    lastIdleEnd = 0;
    fastPhotos = 0;
    pointerDown = false;
    lastInput = 0;
    window.addEventListener("scroll", afterScroll, { passive: true });
  }
  viewport ??= observer("visible");
  if (prefetch && !lookAhead) {
    // The gallery spans the full vertical path, but still clips hidden slides
    // in each horizontal strip. Measure the distance only when a slot opens.
    lookAhead = observer("inColumn", image.closest("#photography") ?? document.body);
    cover = document.querySelector<HTMLImageElement>("img.hero-image");
    cover?.addEventListener("load", schedule);
    cover?.addEventListener("error", schedule);
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("online", schedule);
    window.addEventListener("resize", schedule);
    connection()?.addEventListener?.("change", onConnectionChange);
    for (const type of inputs) window.addEventListener(type, onInput, { capture: true, passive: true });
    document.addEventListener("scroll", onInput, { capture: true, passive: true });
  }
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
      cover?.removeEventListener("load", schedule);
      cover?.removeEventListener("error", schedule);
      cover = null;
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("online", schedule);
      window.removeEventListener("resize", schedule);
      connection()?.removeEventListener?.("change", onConnectionChange);
      for (const type of inputs) window.removeEventListener(type, onInput, true);
      document.removeEventListener("scroll", onInput, true);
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
    const item = queue.get(image);
    if (event.cancelBubble || !item?.active) return;
    if (item.idleStartedAt !== undefined && item.idleStartedAt >= lastScroll) {
      lastIdleEnd = performance.now();
      lastIdleMs = lastIdleEnd - item.idleStartedAt;
      // Some browsers have no estimate or start cold connections at 1.5 Mbps.
      // Require consecutive fast main images, ignoring thumbnails and cache hits.
      if (!item.rail && lastIdleMs >= 30) {
        fastPhotos = event.type === "load" && lastIdleMs < 220 ? fastPhotos + 1 : 0;
      }
    }
    cleanup();
  };
  queue.set(image, {
    image, rail, strip: rail ? null : image.closest(".gallery-rail"),
    active: image.hasAttribute("src"), visible: false, inColumn: false, visibleSince: 0, reveal,
  });
  image.addEventListener("load", done);
  image.addEventListener("error", done);
  viewport.observe(image);
  lookAhead?.observe(image);
  return cleanup;
}

