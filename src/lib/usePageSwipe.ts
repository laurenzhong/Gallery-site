import { useRef, type MouseEvent, type PointerEvent } from "react";

export const mobileReaderQuery = "(max-width: 800px), (max-height: 475px) and (max-width: 980px)";

// Leave the browser's back/forward edges, vertical scroll and pinch gestures alone.
// Touch pointers already capture their target. Explicit capture on the container
// would retarget a normal tap on a photo or link.
export function usePageSwipe(turn: (delta: -1 | 1) => void) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const suppressTap = useRef(false);
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      start.current = null;
      suppressTap.current = false;
      if (event.pointerType !== "touch" || !event.isPrimary || !matchMedia(mobileReaderQuery).matches) return;
      if (event.clientX < 28 || event.clientX > window.innerWidth - 28) return;
      if ((event.target as Element).closest(".fn-plates, input, select")) return;
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onPointerCancel() { start.current = null; },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const point = start.current;
      start.current = null;
      if (!point || event.pointerId !== point.id) return;
      const dx = event.clientX - point.x;
      if (Math.abs(dx) < 48 || Math.abs(dx) < 1.6 * Math.abs(event.clientY - point.y)) return;
      suppressTap.current = true;
      turn(dx < 0 ? 1 : -1);
    },
    onClickCapture(event: MouseEvent<HTMLElement>) {
      if (suppressTap.current && event.detail) {
        event.preventDefault();
        event.stopPropagation();
      }
      suppressTap.current = false;
    },
  };
}
