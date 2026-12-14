// A timestamp must include its offset. A date parsed in the visitor's local
// zone would put the same publication on different days across devices.
export function galleryUpdateDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const timestamp = Date.parse(value);
  const day = value.slice(0, 10);
  if (!Number.isFinite(timestamp) || new Date(day).toISOString().slice(0, 10) !== day) return null;
  return new Intl.DateTimeFormat("sv-SE", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Shanghai",
  }).format(timestamp);
}

export function watchGalleryUpdate(element: HTMLElement, display: (date: string | null) => void) {
  let nearby = !window.IntersectionObserver;
  let requestedAt = -Infinity;
  let pending: AbortController | undefined;
  let latest = "";

  async function refresh() {
    if (!nearby || document.hidden || pending || performance.now() - requestedAt < 30_000) return;
    requestedAt = performance.now();
    const request = new AbortController();
    pending = request;
    const timeout = window.setTimeout(() => request.abort(), 8000);
    let date: string | null = null;
    try {
      const response = await fetch("/gallery-update.json", {
        cache: "no-store", priority: "low", signal: request.signal,
      });
      if (response.ok) date = galleryUpdateDate((await response.json())?.updatedAt);
    } catch {
      // A missing or unavailable publication date must never become today's date.
    } finally {
      window.clearTimeout(timeout);
    }
    if (pending !== request) return;
    pending = undefined;
    if (date && date > latest) latest = date;
    display(date ? latest : null);
  }

  function pause() {
    requestedAt = -Infinity;
    pending?.abort();
    pending = undefined;
  }
  function onVisibility() {
    if (document.hidden) pause();
    else void refresh();
  }
  function onRestore(event: PageTransitionEvent) {
    if (event.persisted) void refresh();
  }
  function onReconnect() {
    if (!pending) requestedAt = -Infinity;
    void refresh();
  }

  const observer = window.IntersectionObserver && new window.IntersectionObserver(entries => {
    nearby = entries[entries.length - 1].isIntersecting;
    if (nearby) void refresh();
  }, { rootMargin: "500px 0px" });
  if (observer) observer.observe(element);
  else queueMicrotask(refresh);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", onRestore);
  window.addEventListener("online", onReconnect);
  return () => {
    nearby = false;
    pause();
    observer?.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", onRestore);
    window.removeEventListener("online", onReconnect);
  };
}
