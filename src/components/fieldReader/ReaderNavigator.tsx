import { useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp } from "lucide-react";
import type { ReaderEntry } from "./FieldReader";
import { readerVisible, replaceReadingPosition } from "./readerHistory";
import { alongTrack, interval, mix, numberLabel, stopDistances } from "./track";
import { ElevationProfile } from "./ElevationProfile";
import { ReaderMap } from "./ReaderMap";
import { usePageSwipe } from "../../lib/usePageSwipe";
import { readingIndex } from "./readingPosition";

type NavigatorProps = {
  toolbar: ReactNode;
  children: ReactNode;
  entries: ReaderEntry[];
  start: number;
  trail: boolean;
  overview: boolean;
};

export function ReaderNavigator({ toolbar, children, entries, start, trail, overview }: NavigatorProps) {
  const side = useRef<HTMLElement>(null);
  const anchors = useRef<number[]>([]);
  const readingHeight = useRef(0);
  const [active, setActive] = useState(start);
  // Rapid arrow presses advance from the requested station while the document
  // is still travelling through intermediate cards.
  const [destination, setDestination] = useState<number | null>(null);
  const [distance, setDistance] = useState(trail ? stopDistances[start] : 0);
  const [preview, setPreview] = useState<number | null>(null);
  const [mode, setMode] = useState<"auto" | "overview" | "follow">(overview ? "auto" : "follow");
  const [collapsed, setCollapsed] = useState(false);
  const scrubY = useRef<number | null>(null);
  const dragging = useRef(false);
  const idleTimer = useRef<number | undefined>(undefined);
  const waitingForPhotos = useRef(false);
  const readingStop = useEffectEvent(() => destination ?? active);

  // Read the final rendered card after scrolling settles. Moving across the
  // introduction leaves an unselected overview shareable as an overview.
  const rememberSettled = useEffectEvent(() => {
    if (destination !== null || dragging.current || scrubY.current === window.scrollY) return;
    if (mode === "auto" && window.scrollY <= anchors.current[0] + 1) return;
    remember(active);
  });

  useLayoutEffect(() => {
    const sidebar = side.current!;
    const reader = sidebar.closest(".fn-spread")!;
    const cards = Array.from(reader.querySelectorAll<HTMLElement>(".fn-page"));
    let frame = 0;
    let resizeFrame = 0;

    function measure() {
      const stacked = getComputedStyle(reader).display === "block";
      const pad = stacked ? sidebar.offsetHeight + 6 : parseFloat(getComputedStyle(sidebar).top) || 0;
      readingHeight.current = window.innerHeight - pad;
      cards.at(-1)!.style.minHeight = Math.max(stacked ? 0 : sidebar.offsetHeight, readingHeight.current - 24) + "px";
      anchors.current = cards.map(card => Math.max(0, window.scrollY + card.getBoundingClientRect().top - pad));
    }

    function follow() {
      frame = 0;
      const y = window.scrollY;
      if (dragging.current || scrubY.current === y || !readerVisible()) return;
      scrubY.current = null;
      const values = anchors.current;
      setDestination(i => i !== null && Math.abs(values[i] - y) <= 1 ? null : i);
      if (y > values[0] + 1) setMode(previous => previous === "auto" ? "follow" : previous);
      setActive(readingIndex(values, y, readingHeight.current));
      if (!trail) return;
      const { left, right, t } = interval(values, y);
      setPreview(null);
      // Pin exact station values after scrollTo rounds to the nearest CSS pixel.
      setDistance(y <= values[left] + 1 ? stopDistances[left] : y >= values[right] - 1 ? stopDistances[right]
        : mix(stopDistances[left], stopDistances[right], t));
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(follow); }
    function onScroll() {
      if (window.scrollY === lastY) return;
      lastY = window.scrollY;
      window.clearTimeout(idleTimer.current);
      if (!readerVisible() || dragging.current) return;
      schedule();
      idleTimer.current = window.setTimeout(rememberSettled, 200);
    }
    // Collapsing the map changes the last chapter's minimum height. Avoid
    // resizing an observed ancestor during the ResizeObserver callback.
    let width = window.innerWidth;
    function resize() {
      if (!resizeFrame) resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        const rotated = width !== window.innerWidth && window.scrollY >= anchors.current[0] - 1;
        width = window.innerWidth;
        measure();
        if (rotated && readerVisible()) {
          scrubY.current = null;
          window.scrollTo({ top: anchors.current[readingStop()], behavior: "instant" });
        }
        schedule();
      });
    }
    function interrupt() { setDestination(null); }

    // Photos may arrive after the reader has moved on from the initial station.
    // Align that chapter again once its predecessors have their full height.
    const restore = waitingForPhotos.current && window.scrollY >= anchors.current[0] - 1;
    waitingForPhotos.current = trail && entries.every(entry => !entry.photos.length);
    measure();
    if (restore || !overview) {
      window.scrollTo({ top: anchors.current[restore ? readingStop() : start], behavior: "instant" });
    }
    let lastY = window.scrollY;
    follow();
    const observer = new ResizeObserver(resize);
    observer.observe(reader);
    observer.observe(sidebar);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", resize);
    window.addEventListener("wheel", interrupt, { passive: true });
    window.addEventListener("touchmove", interrupt, { passive: true });
    window.addEventListener("keydown", interrupt);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resizeFrame);
      window.clearTimeout(idleTimer.current);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", resize);
      window.removeEventListener("wheel", interrupt);
      window.removeEventListener("touchmove", interrupt);
      window.removeEventListener("keydown", interrupt);
    };
  }, [start, entries, trail, overview]);

  useLayoutEffect(() => {
    const card = side.current?.closest(".fn-spread")?.querySelectorAll(".fn-page")[active];
    card?.setAttribute("aria-current", "step");
    return () => card?.removeAttribute("aria-current");
  }, [active, entries]);

  function remember(index: number) {
    window.clearTimeout(idleTimer.current);
    replaceReadingPosition(trail ? { stop: index } : { photo: entries[index].photos[0] });
  }

  function jump(index: number) {
    if (!entries[index]) return;
    remember(index);
    setDestination(Math.abs(anchors.current[index] - window.scrollY) > 1 ? index : null);
    scrubY.current = null;
    setPreview(null);
    setMode("follow");
    window.scrollTo({
      top: anchors.current[index],
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  function seek(metres: number, commit = true) {
    const { left, right, t } = interval(stopDistances, metres);
    const top = mix(anchors.current[left], anchors.current[right], t);
    const index = readingIndex(anchors.current, top, readingHeight.current);
    window.clearTimeout(idleTimer.current);
    dragging.current = !commit;
    if (commit) remember(index);
    setDestination(null);
    setPreview(null);
    setMode("follow");
    setActive(index);
    setDistance(metres);
    window.scrollTo({ top, behavior: "instant" });
    scrubY.current = window.scrollY;
  }

  const sample = trail ? alongTrack(preview ?? distance) : null;
  const step = destination ?? active;
  const swipe = usePageSwipe(delta => jump(step + delta));
  // Disabling a focused arrow during smooth scrolling can cancel the trip
  // in Chromium. Wait for the requested chapter to arrive.
  return <>
    <aside className={`fn-side${collapsed ? " is-compact" : ""}`} ref={side} aria-label={trail ? "路线与海拔" : "拍摄地点"}>
      <div className="fn-toolbar">
        {toolbar}
        <button className="fn-fold" type="button" aria-expanded={!collapsed} aria-controls="fn-route-map"
          aria-label={collapsed ? "展开地图" : "收起地图"} onClick={() => setCollapsed(value => !value)}>
          <span>{collapsed ? "展开地图" : "收起地图"}</span>
          {collapsed ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
        </button>
      </div>
      <div id="fn-route-map">
        <ReaderMap entries={entries} sample={sample} current={active} overview={mode !== "follow"}
          onMode={next => setMode(next ? "overview" : "follow")} onJump={jump} />
        {sample && <ElevationProfile distance={distance} sample={sample} previewing={preview !== null}
          onPreview={setPreview} onSeek={seek} />}
      </div>
      <div className="fn-step">
        <button type="button" aria-label="上一个点" disabled={!step && destination === null} onClick={() => jump(step - 1)}><ArrowLeft size={19} aria-hidden="true" /></button>
        <a href={entries[active].mapHref} aria-live="polite">
          <span>{numberLabel(active)} / {String(entries.length).padStart(2, "0")}　{entries[active].title}</span>
          <span>{trail ? "在地图查看本站" : "在地图查看拍摄点"} ↗</span>
        </a>
        <button type="button" aria-label="下一个点" disabled={step === entries.length - 1 && destination === null} onClick={() => jump(step + 1)}><ArrowRight size={19} aria-hidden="true" /></button>
      </div>
    </aside>
    <div className="fn-pages" {...swipe}>{children}</div>
  </>;
}
