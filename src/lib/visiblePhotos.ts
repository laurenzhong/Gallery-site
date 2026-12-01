type Ticket = { image: HTMLImageElement; start: () => void };

// Admit visible gallery photos before starting another transfer on a slow connection.
const waiting = new Map<Element, Ticket>();
const visible = new Set<Ticket>();
const active = new Set<Ticket>();
let observer: IntersectionObserver | undefined;
let frame = 0;

function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const center = window.innerHeight / 2;
    const distance = (ticket: Ticket) => {
      const box = ticket.image.getBoundingClientRect();
      return Math.max(0, box.top - center, center - box.bottom);
    };
    for (const ticket of [...visible].sort((a, b) => distance(a) - distance(b))) {
      if (active.size >= 2) break;
      visible.delete(ticket);
      observer?.unobserve(ticket.image);
      active.add(ticket);
      ticket.start();
    }
  });
}

export function watchVisiblePhoto(image: HTMLImageElement, start: () => void) {
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      const ticket = waiting.get(entry.target);
      if (!ticket) continue;
      if (entry.isIntersecting) visible.add(ticket);
      else visible.delete(ticket);
    }
    schedule();
  });
  const ticket = { image, start };
  const release = () => {
    visible.delete(ticket);
    active.delete(ticket);
    waiting.delete(image);
    observer?.unobserve(image);
    image.removeEventListener("load", release);
    image.removeEventListener("error", release);
    if (!waiting.size) { observer?.disconnect(); observer = undefined; }
    schedule();
  };
  waiting.set(image, ticket);
  image.addEventListener("load", release);
  image.addEventListener("error", release);
  observer.observe(image);
  return release;
}
