import { useEffect, useRef } from "react";
import { Reader, type ExploreProps } from "./Reader";
import LightClock from "./LightClock";

function PhotoCursor() {
  const hint = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const cursor = hint.current!;
    const room = cursor.parentElement!;
    const enabled = matchMedia("(hover: hover) and (pointer: fine) and (min-width: 761px) and (prefers-reduced-motion: no-preference)");
    const hide = () => cursor.classList.remove("visible");
    function move(event: PointerEvent) {
      if (!enabled.matches || event.pointerType !== "mouse" || event.buttons ||
          !(event.target instanceof Element) || !event.target.closest("[data-photo]")) return hide();
      const { clientX: x, clientY: y } = event;
      cursor.style.transform = `translate3d(${x + (x > innerWidth - 76 ? -70 : 14)}px,${y + (y > innerHeight - 76 ? -70 : 14)}px,0)`;
      cursor.classList.add("visible");
    }
    const controller = new AbortController();
    const { signal } = controller;
    room.addEventListener("pointermove", move, { signal, passive: true });
    room.addEventListener("pointerleave", hide, { signal });
    room.addEventListener("pointerdown", hide, { signal });
    window.addEventListener("scroll", hide, { signal, passive: true });
    window.addEventListener("blur", hide, { signal });
    enabled.addEventListener("change", hide, { signal });
    return () => controller.abort();
  }, []);
  return <span className="explore-cursor" ref={hint} aria-hidden="true" lang="en">View</span>;
}

// The clock's code and styles can load while the archive request is in flight.
export default function ClockReader(props: ExploreProps) {
  return (
    <Reader {...props}>
      {view => <>
        <LightClock settings={props.clock} {...view} />
        {!props.viewerOpen && <PhotoCursor />}
      </>}
    </Reader>
  );
}
