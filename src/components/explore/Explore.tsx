import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import type { ExploreRoom } from "../../lib/exploreRooms";
import type { Photo } from "../../data/photos";
import type { GalleryContent } from "../../lib/galleryContent";
import type { LightClockSettings, YearbookSettings } from "../../lib/galleryFeatures";
import { collectArchive } from "../../lib/yearArchive";
import snapshot from "../../data/yearArchive.json";
import { archiveFrames } from "./archiveFrames";
import snapshotCovers from "./yearbookStoryCovers.json";
import type { OpenFrame } from "./catalog";
import "../previewShell.css";
import "./explore.css";
import Yearbook from "./Yearbook";

const LightClock = lazy(() => import("./LightClock"));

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
      cursor.style.transform = `translate3d(${x + (x > innerWidth - 76 ? -70 : 14)}px, ${y + (y > innerHeight - 76 ? -70 : 14)}px, 0)`;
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

type ExploreProps = {
  room: ExploreRoom;
  yearbook: YearbookSettings;
  clock: LightClockSettings;
  content: GalleryContent;
  viewerOpen: boolean;
  onOpen: (photo: Photo, selection: Photo[]) => void;
};

function Reader({ room, yearbook, clock, content, viewerOpen, onOpen }: ExploreProps) {
  const dated = useMemo(() => {
    // Use the same story selection rule before and after the live catalogue arrives.
    const index = content.archive?.index ?? (content.source === "cms"
      ? collectArchive(false, content.photos) : collectArchive(false, undefined, snapshot));
    const frames = archiveFrames(index.frames, content.storyCoverIds ?? (room === "yearbook" ? snapshotCovers : undefined));
    return frames.filter(frame => frame.at && (room !== "light-clock" || !frame.at.endsWith("T00:00:00")));
  }, [content.archive, content.photos, content.source, content.storyCoverIds, room]);
  const openFrame: OpenFrame = (frame, selection) => {
    onOpen(frame.photo, selection.map(item => item.photo));
  };
  if (!dated.length) return <p className="reader-status">暂无记录拍摄时间的照片。</p>;
  return (
    <>
      {content.error && <p role="status">照片库暂时无法连接，当前显示最近一次发布的归档。</p>}
      {room === "yearbook"
        ? <Yearbook settings={yearbook} dated={dated} onOpen={openFrame} viewerOpen={viewerOpen} />
        : <LightClock settings={clock} dated={dated} onOpen={openFrame} viewerOpen={viewerOpen} />}
      {!viewerOpen && room === "light-clock" && <PhotoCursor />}
    </>
  );
}

export default function Explore(props: ExploreProps) {
  const loading = <p className="reader-status" role="status">正在载入照片…</p>;
  return (
    <div className="explore-room" data-room={props.room} lang="zh-CN">
      {props.room === "yearbook" ? <Reader {...props} /> : (
        <Suspense fallback={loading}>
          {props.content.isLoading ? loading : <Reader {...props} />}
        </Suspense>
      )}
    </div>
  );
}
