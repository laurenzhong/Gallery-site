import type { Photo } from "../data/photos";
import { type CSSProperties, useContext, useLayoutEffect, useRef } from "react";
import { ArrowLeft, ArrowRight, BookOpen } from "lucide-react";
import type { StoryRoute } from "../data/storyRoutes";
import { maclehoseSection2 } from "../data/routes/maclehoseSection2";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { routeStoryHref } from "../lib/mapRoutes";
import { AtlasContext } from "../lib/useGalleryFeatures";
import { mobileReaderQuery, usePageSwipe } from "../lib/usePageSwipe";
import { createScrollReveal, revealDetailOnScroll } from "../lib/revealOnScroll";
import type { PhotoStop } from "../lib/photoMapData";
import { LightboxFilmstrip } from "./LightboxFilmstrip";
import { AtlasPeek } from "./AtlasPeek";
import { captureTime, fieldArea, fieldAreas, fieldHref } from "./fieldReader/locations";
import { distanceM, elevationM, km, numberLabel, total } from "./fieldReader/track";
import "./atlasPrint.css";
import "./atlasMotion.css";

// On narrow screens the panel sits below the map. Use a fixed inset so a long
// walking route doesn't need to fit on the screen to start its entrance.
const revealPanel = createScrollReveal({ rootMargin: "0px 0px -32px" });

function coordinateLabel(stop: PhotoStop) {
  if (stop.photo.coordinateVisibility === "approximate") return "Approximate location";
  if (stop.coordinateSource === "route") return stop.note;
  return `${Math.abs(stop.lat).toFixed(3)}° ${stop.lat < 0 ? "S" : "N"}   ${Math.abs(stop.lng).toFixed(3)}° ${stop.lng < 0 ? "W" : "E"}`;
}

export function AtlasPrint({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const full = useRef<HTMLImageElement>(null);
  const ratio = photo.width > 1 && photo.height > 1 ? photo.width / photo.height : undefined;
  // Fallback for browsers without sizes=auto. The tablet print is at most 230px tall inside the mat.
  const tabletWidth = ratio ? `min(37vw, ${Math.ceil(230 * ratio)}px)` : "37vw";
  useLayoutEffect(() => {
    const image = full.current;
    if (!image || (image.complete && image.naturalWidth)) return;
    const url = new URL(photo.mapSrc ?? sizedImageUrl(photo.src, 160), location.origin).href;
    const marker = Array.from(document.querySelectorAll<HTMLImageElement>(".atlas-pin img"))
      .find(i => i.complete && i.naturalWidth && i.currentSrc === url);
    if (!marker) return;
    image.style.backgroundImage = `url(${JSON.stringify(marker.currentSrc)})`;
    return () => { image.style.backgroundImage = ""; };
  }, [photo.mapSrc, photo.src]);
  return <button type="button" className="atlas-print" onClick={onOpen} aria-label={`Open photograph: ${photo.title}`}>
    <img ref={full} style={{ "--atlas-print-width": ratio && `calc(100cqh * ${ratio})` } as CSSProperties}
      src={photo.previewSrc ?? sizedImageUrl(photo.src, 800)}
      srcSet={photo.previewSrc ? undefined : imageSrcSet(photo.src, [160, 320, 480, 640, 960, 1400])}
      loading="lazy" sizes={`auto, (max-width: 760px) 34vw, (max-width: 980px) ${tabletWidth}, 25vw`} fetchPriority="high"
      onLoad={event => { event.currentTarget.style.backgroundImage = ""; }}
      alt={photo.altText ?? photo.title} />
    <span aria-hidden="true">↗</span>
  </button>;
}

export function AtlasPhotoCard({ stop, index, photos, onSelect, onOpen, onClose }: {
  onClose: () => void; stop: PhotoStop; index: number; photos: Photo[]; onSelect: (index: number, mapHeight?: number) => void; onOpen: () => void;
}) {
  const photo = stop.photo;
  const count = photos.length;
  // Shitang is a named location in the original local folder archive.
  const place = photo.place || (photo.category === "石塘度假区" ? photo.category : undefined);
  const heading = photo.spot || place || photo.title;
  const caption = [...new Set([photo.spot && place, photo.title, photo.category])]
    .filter(value => value && value !== heading && value !== "未分类");
  const area = fieldArea(photo);
  const { areas } = useContext(AtlasContext);
  const areaLabel = area && (areas.find(item => item.id === area)?.label ?? fieldAreas[area]);
  const date = captureTime(photo).slice(0, 10);
  return <>
    <aside className="atlas-card" aria-label="Selected photograph" ref={revealPanel}>
      <div className="atlas-card__bar">
        <button type="button" onClick={onClose}>← 返回地图</button>
        <span>{String(index + 1).padStart(2, "0")} / {String(count).padStart(2, "0")}</span>
      </div>
      <AtlasPrint photo={photo} onOpen={onOpen} />
      <div className="atlas-card__caption" aria-live="polite">
        <span className="atlas-card__meta" title={coordinateLabel(stop)}>{areaLabel
          ? [areaLabel, date].filter(Boolean).join("　/　") : coordinateLabel(stop)}</span>
        <h2>{heading}</h2>
        {caption.length > 0 && <p>{caption.join(" · ")}</p>}
        {areaLabel && <a className="atlas-place-link" href={fieldHref(photo)}>按拍摄时间浏览{areaLabel.split(" · ").at(-1)} <span aria-hidden="true">↗</span></a>}
      </div>
      <div className="atlas-card__actions">
        <button type="button" onClick={onOpen}>查看大图 <span aria-hidden="true">↗</span></button>
        {count > 1 && <div><button type="button" aria-label="Previous mapped photograph" onClick={() => onSelect((index + count - 1) % count)}>←</button><button type="button" aria-label="Next mapped photograph" onClick={() => onSelect((index + 1) % count)}>→</button></div>}
      </div>
      <LightboxFilmstrip photos={photos} index={index} onNavigate={onSelect} railOnly />
    </aside>
    <AtlasPeek photo={photo} title={photo.title || heading} index={index} count={count} onSelect={onSelect} onOpen={onOpen} onClose={onClose} />
  </>;
}

export function AtlasRouteCard({ routes, route, stopIndex, stopPhotos, onRoute, onStop, onOpen }: {
  routes: StoryRoute[]; route?: StoryRoute; stopIndex: number; stopPhotos: Photo[];
  onRoute: (routeId: string | null) => void; onStop: (index: number) => void; onOpen: (photo: Photo) => void;
}) {
  const { trailAvailable, trailTitle } = useContext(AtlasContext);
  function move(delta: number) {
    const next = stopIndex + delta;
    if (route?.stops[next]) onStop(next);
  }
  const swipe = usePageSwipe(move);
  const stop = route?.stops[stopIndex];
  const readerStop = stop ? maclehoseSection2.stops.findIndex(s => s.id === stop.id) : -1;
  if (trailAvailable && route?.id === maclehoseSection2.id && stop && readerStop >= 0) {
    const chapter = maclehoseSection2.stops[readerStop];
    const name = stop.localTitle || chapter.localTitle || stop.title;
    const point = chapter.trackIndex;
    return <aside className="atlas-card atlas-route atlas-walk" aria-label="路线站点" ref={revealPanel}
      {...swipe}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        if (!window.matchMedia(mobileReaderQuery).matches) return;
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }}>
      <div className="atlas-route__stops" aria-label="选择站点">
        {route.stops.map((s, i) => <button key={s.id} type="button" aria-pressed={i === stopIndex}
          title={s.localTitle || s.title} aria-label={`${numberLabel(i)} ${s.title}`} onClick={() => onStop(i)}>
          <span>{numberLabel(i)}</span>
        </button>)}
      </div>
      {stopPhotos[0] && <AtlasPrint photo={stopPhotos[0]} onOpen={() => onOpen(stopPhotos[0])} />}
      <div className="atlas-walk__detail">
        <div className="atlas-card__caption" aria-live="polite">
          <span className="atlas-card__meta">{numberLabel(stopIndex)} / {String(route.stops.length).padStart(2, "0")}　{stop.title}</span>
          <h2>{name}</h2>
          <span className="atlas-card__meta">{km(distanceM[point])} km · GPX 海拔 {elevationM[point]} m</span>
        </div>
        {route.stops.length > 1 && <small className="atlas-walk__swipe">
          {stopIndex === 0 ? "左滑看下一站" : stopIndex === route.stops.length - 1 ? "右滑看上一站" : "左右滑动切换站点"}
        </small>}
        <div className="atlas-walk__actions">
          <button type="button" aria-label="上一站" disabled={stopIndex === 0} onClick={() => onStop(stopIndex - 1)}><ArrowLeft size={17} /></button>
          <button type="button" aria-label="下一站" disabled={stopIndex === route.stops.length - 1} onClick={() => onStop(stopIndex + 1)}><ArrowRight size={17} /></button>
        </div>
      </div>
      <a className="atlas-place-link atlas-walk__read" href={routeStoryHref(route.id, stop.id)}>
        <BookOpen size={17} aria-hidden="true" />路线故事 · 从{name}读起 <ArrowRight size={17} aria-hidden="true" />
      </a>
    </aside>;
  }
  if (!route) return <aside className="map-hub-demo__sidebar" aria-label="Walking routes">
    <div className="map-hub-demo__sidebar-heading" ref={revealDetailOnScroll}>
      <p className="map-hub-demo__eyebrow">Follow a route</p>
      <h2>Walk the line<br /><em>between images.</em></h2>
    </div>
    <div className="map-hub-demo__route-list">
      {routes.map((walk, i) => <div className="map-hub-demo__route-row" key={walk.id} ref={revealDetailOnScroll}>
        <a className="map-hub-demo__route-card" href={routeStoryHref(walk.id)}>
          <span className="map-hub-demo__route-number">{String(i + 1).padStart(2, "0")}</span>
          <span className="map-hub-demo__route-copy"><strong>{walk.id === maclehoseSection2.id ? trailTitle : <>{walk.title} {walk.titleEmphasis}</>}</strong>
            <small>{walk.id === maclehoseSection2.id
              ? `路线故事 · ${km(total)} km · ${maclehoseSection2.stops.length} 站`
              : `${walk.stats.distance} km · ${walk.stops.length} stops`}</small></span>
          <span aria-hidden="true">↗</span>
        </a>
        <button type="button" className="map-hub-demo__route-focus" aria-label={`Show ${walk.title} on map`} onClick={() => onRoute(walk.id)}>On map</button>
      </div>)}
    </div>
  </aside>;
  return <aside className="atlas-card atlas-route" aria-label="Walking route details" ref={revealPanel}>
    <div className="atlas-card__bar"><span>Walking routes</span><button type="button" onClick={() => onRoute(null)}>All walks ↩</button></div>
      <div className="atlas-card__caption"><span className="atlas-card__meta">{route.stats.distance} km · {route.stops.length} stops</span>
        <h2>{route.title} {route.titleEmphasis}</h2>
        {trailAvailable && route.id === maclehoseSection2.id && (
          <a className="atlas-place-link" href="/field-notes">
            路线故事 <span aria-hidden="true">↗</span>
          </a>
        )}
      </div>
      <div className="atlas-route__stops">{route.stops.map((s, i) =>
        <button type="button" aria-pressed={i === stopIndex} key={s.id} onClick={() => onStop(i)}><span>{String(i + 1).padStart(2, "0")}</span>{s.title}</button>
      )}</div>
      {stop && <div className="atlas-route__note" aria-live="polite">
        {stopPhotos[0] && <AtlasPrint photo={stopPhotos[0]} onOpen={() => onOpen(stopPhotos[0])} />}
        {stop.note && <p key={stop.id} ref={revealPanel}>{stop.note}</p>}
      </div>}
  </aside>;
}
