type Ticket = { image: HTMLImageElement; setStarted: (started: boolean) => void; startedAt: number };

// Admit visible gallery photos before starting another transfer on a slow connection.
const waiting = new Map<Element, Ticket>();
const visible = new Set<Ticket>();
const nearby = new Set<Ticket>();
const active = new Set<Ticket>();
let observer: IntersectionObserver | undefined;
let nearbyObserver: IntersectionObserver | undefined;
let frame = 0;
let retryTimer = 0;

function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const center = window.innerHeight / 2;
    const distance = (ticket: Ticket) => {
      const box = ticket.image.getBoundingClientRect();
      return Math.max(0, box.top - center, center - box.bottom);
    };
    const start = (ticket: Ticket) => {
      active.add(ticket);
      ticket.startedAt = performance.now();
      ticket.setStarted(true);
    };
    for (const ticket of [...visible].filter(t => !active.has(t)).sort((a, b) => distance(a) - distance(b))) {
      if (active.size >= 2) {
        const outside = [...active].find(t => !visible.has(t));
        if (!outside) break;
        // Preserve short transfers. A stalled offscreen photo must eventually yield its slot.
        const remaining = outside.startedAt + 400 - performance.now();
        if (remaining > 0) {
          if (!retryTimer) retryTimer = window.setTimeout(() => { retryTimer = 0; schedule(); }, remaining);
          break;
        }
        active.delete(outside);
        outside.setStarted(false);
      }
      start(ticket);
    }
    // Use one spare slot to get a head start on normal vertical scrolling.
    if (active.size < 2 && [...active].every(ticket => visible.has(ticket))) {
      const next = [...nearby].filter(t => !visible.has(t) && !active.has(t)).sort((a, b) => distance(a) - distance(b))[0];
      if (next) start(next);
    }
  });
}

function observe(tickets: Set<Ticket>, rootMargin: string) {
  return new IntersectionObserver(entries => {
    for (const entry of entries) {
      const ticket = waiting.get(entry.target);
      if (!ticket) continue;
      if (entry.isIntersecting) tickets.add(ticket);
      else tickets.delete(ticket);
    }
    schedule();
  }, { rootMargin });
}

export function watchVisiblePhoto(image: HTMLImageElement, setStarted: (started: boolean) => void) {
  observer ??= observe(visible, "0px");
  nearbyObserver ??= observe(nearby, "0px 0px 320px 0px");
  const ticket = { image, setStarted, startedAt: 0 };
  const finished = () => { if (active.has(ticket)) release(); };
  const release = () => {
    visible.delete(ticket);
    nearby.delete(ticket);
    active.delete(ticket);
    waiting.delete(image);
    observer?.unobserve(image);
    nearbyObserver?.unobserve(image);
    image.removeEventListener("load", finished);
    image.removeEventListener("error", finished);
    if (!waiting.size) {
      observer?.disconnect(); observer = undefined;
      nearbyObserver?.disconnect(); nearbyObserver = undefined;
      window.clearTimeout(retryTimer); retryTimer = 0;
    }
    schedule();
  };
  waiting.set(image, ticket);
  image.addEventListener("load", finished);
  image.addEventListener("error", finished);
  observer.observe(image);
  nearbyObserver.observe(image);
  return release;
}
