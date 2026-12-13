import type L from "leaflet";

type Hint = "wheel" | "touch";
type Position = Pick<Touch, "clientX" | "clientY">;

export function enableAtlasGestures(map: L.Map, onHint: (hint: Hint | null) => void): () => void {
  const container = map.getContainer();
  const previousAction = container.style.touchAction;
  const listeners = new window.AbortController();
  const capture = { capture: true, passive: true, signal: listeners.signal };
  const shown = new Set<Hint>();
  let timeout: number | undefined;

  function dismiss() {
    if (timeout === undefined) return;
    window.clearTimeout(timeout);
    timeout = undefined;
    onHint(null);
  }

  function suggest(hint: Hint) {
    if (shown.has(hint)) return;
    shown.add(hint);
    dismiss();
    onHint(hint);
    timeout = window.setTimeout(dismiss, 2000);
  }

  // Leave modified wheels (including trackpad pinches) to Leaflet's normal
  // pointer-centred zoom. Regular wheels keep their native scrolling action.
  container.addEventListener("wheel", event => {
    if (event.ctrlKey || event.metaKey) return dismiss();
    event.stopPropagation();
    if (event.deltaY) suggest("wheel");
  }, capture);
  container.addEventListener("click", dismiss, capture);
  container.addEventListener("keydown", dismiss, capture);

  // Suspend just the one-finger drag handler before it grabs the document.
  // Leaflet TouchZoom tracks both the distance and midpoint of a finger pair.
  container.style.touchAction = "pan-y";
  let resumeDrag = false;
  let first: Position | undefined;
  function start(point?: Position) {
    if (map.dragging.enabled()) {
      map.dragging.disable();
      resumeDrag = true;
    }
    first = point;
    if (!first) dismiss();
  }
  function move(point?: Position) {
    if (!first || !point) return;
    if (Math.hypot(point.clientX - first.clientX, point.clientY - first.clientY) < 10) return;
    first = undefined;
    suggest("touch");
  }
  function end() {
    first = undefined;
    if (resumeDrag) map.dragging.enable();
    resumeDrag = false;
  }

  if ("ontouchstart" in window || window.TouchEvent) {
    container.addEventListener("touchstart", e => start(e.touches.length === 1 ? e.touches[0] : undefined), capture);
    container.addEventListener("touchmove", e => move(e.touches[0]), capture);
    const finish = (e: TouchEvent) => { if (!e.touches.length) end(); };
    container.addEventListener("touchend", finish, capture);
    container.addEventListener("touchcancel", finish, capture);
  } else {
    // Match Leaflet's pointer fallback on touchscreens without Touch Events.
    container.addEventListener("pointerdown", e => { if (e.pointerType === "touch") start(e.isPrimary ? e : undefined); }, capture);
    container.addEventListener("pointermove", e => { if (e.pointerType === "touch") move(e); }, capture);
    const finish = (e: PointerEvent) => { if (e.pointerType === "touch" && e.isPrimary) end(); };
    container.addEventListener("pointerup", finish, capture);
    container.addEventListener("pointercancel", finish, capture);
  }

  return () => {
    listeners.abort();
    container.style.touchAction = previousAction;
    end();
    dismiss();
  };
}
