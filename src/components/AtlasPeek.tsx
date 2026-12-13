import { ArrowUpRight, ChevronDown, X } from "lucide-react";
import { type Touch, useLayoutEffect, useRef, useState } from "react";
import type { Photo } from "../data/photos";
import { atlasPinImage } from "../lib/photoMapMarker";
import "./atlasPeek.css";

// Keep the full print and filmstrip in the document, below the interactive map.
export function AtlasPeek({ photo, title, index, count, onOpen, onClose, onSelect }: {
  photo: Photo; title: string; index: number; count: number; onOpen: () => void; onClose: () => void;
  onSelect: (index: number, mapHeight?: number) => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const touch = useRef<Touch | null>(null);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const workspace = anchor.current?.closest(".map-hub-demo__workspace");
    const map = workspace?.querySelector(".map-hub-demo__map-frame");
    const back = workspace?.querySelector(".atlas-card__bar button");
    if (!map || !back) return;
    const narrow = window.matchMedia("(max-width: 980px)");
    const update = () => {
      const bottom = window.innerHeight;
      const rect = back.getBoundingClientRect();
      // Keep the peek for a sliver of card, but yield before the first
      // interactive control can sit underneath it.
      setVisible(narrow.matches && map.getBoundingClientRect().top < bottom && rect.top + rect.height / 2 > bottom);
    };
    const observer = new IntersectionObserver(update, { threshold: [0, .5] });
    observer.observe(map);
    observer.observe(back);
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  function showDetails() {
    const card = anchor.current?.closest(".map-hub-demo__workspace")?.querySelector<HTMLElement>(".atlas-card");
    if (!card) return;
    card.querySelector<HTMLButtonElement>(".atlas-print")?.focus({ preventScroll: true });
    // Leave space for the full print without scrolling its map pin off screen.
    const mapHeight = window.innerHeight - card.offsetHeight - 32;
    if (mapHeight > 100) onSelect(index, mapHeight);
    card.scrollIntoView({
      block: card.offsetHeight + 40 > window.innerHeight ? "start" : "end",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  function step(direction: number) {
    if (count > 1) onSelect((index + direction + count) % count);
  }

  return <div ref={anchor} className="atlas-peek" hidden={!visible}>
    {visible && <>
      <button type="button" className="atlas-peek__open"
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          onOpen();
        }}
        onKeyDown={event => {
          if (count < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
          event.preventDefault();
          step(event.key === "ArrowLeft" ? -1 : 1);
        }}
        onTouchStart={event => {
          touch.current = event.touches.length === 1 ? event.touches[0] : null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={event => {
          const start = touch.current;
          touch.current = null;
          const end = event.changedTouches[0];
          if (!start || !end || count < 2) return;
          const dx = end.clientX - start.clientX;
          if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(end.clientY - start.clientY) * 1.35) return;
          event.preventDefault();
          step(dx < 0 ? 1 : -1);
        }}
        aria-label={`Open photograph ${index + 1} of ${count}: ${photo.title}`}>
        <img src={atlasPinImage(photo)} alt="" />
        <span aria-live="polite"><strong>{title}</strong>
          <small>
            {count > 1 && <span>{String(index + 1).padStart(2, "0")}/{String(count).padStart(2, "0")}</span>}
            看大图 <ArrowUpRight size={14} aria-hidden="true" />
          </small>
        </span>
      </button>
      <button type="button" className="atlas-peek__expand" onClick={showDetails}>
        {count > 1 ? `展开 ${count} 张` : "查看详情"} <ChevronDown size={16} aria-hidden="true" />
      </button>
      <button type="button" className="atlas-peek__close" aria-label="Close preview" onClick={onClose}>
        <X size={18} aria-hidden="true" />
      </button>
    </>}
  </div>;
}
