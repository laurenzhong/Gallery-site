import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import type { Photo } from "../../data/photos";
import type { RouteCoordinate } from "../../data/storyRoutes";
import type { AtlasSettings } from "../../lib/atlasSettings";
import { AtlasContext } from "../../lib/useGalleryFeatures";
import { imageSrcSet, sizedImageUrl } from "../../lib/imageUrl";
import { mapRouteHref } from "../../lib/mapRoutes";
import { photoPath, photoSlug } from "../../lib/routes";
import { revealOnScroll } from "../../lib/revealOnScroll";
import { areaPhotos, captureTime, fieldArea, fieldAreas, fieldHref, photoKey, type FieldArea } from "./locations";
import { canReturnToMap, replaceReadingPosition } from "./readerHistory";
import { ascentM, distanceM, elevationM, km, numberLabel, stops } from "./track";
import { ReaderNavigator } from "./ReaderNavigator";
import "./fieldReader.css";

type ReaderProps = {
  photos: Photo[];
  storyCoverIds?: string[];
  viewedPhotoId?: string;
  restoredPhotoId?: string;
  onOpen: (index: number, photos?: Photo[]) => void;
};

export type ReaderEntry = {
  title: string;
  label: string;
  note: string;
  coordinate: RouteCoordinate;
  mapHref: string;
  photo?: Photo;
  story?: string;
  crossLink?: string;
  relatedStop?: number;
};

function photoTitle(photo: Photo) {
  return photo.title || photo.filename;
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

// Only current publications can contribute photographs or stories. The story
// router also accepts the cover's photo slug, including for duplicate assets.
function collect(photos: Photo[], storyCoverIds: string[] | undefined, params: URLSearchParams,
  stations: AtlasSettings["stations"], trailAvailable: boolean) {
  const covers = storyCoverIds && new Set(storyCoverIds);
  const stories = new Map<string, string>();
  const byKey = new Map<string, Photo>();
  for (const photo of photos) {
    const key = photoKey(photo);
    if (!byKey.has(key) || fieldArea(photo)) byKey.set(key, photo);
    if (covers?.has(photo.id)) stories.set(key, photoSlug(photo));
  }
  const target = params.get("photo");
  const requested = params.get("area");
  const explicit = requested && Object.hasOwn(fieldAreas, requested) ? requested as FieldArea : "maclehose";
  const match = target && byKey.get(target);
  const area = (match && fieldArea(match)) || explicit;
  const trail = area === "maclehose";
  const entries: ReaderEntry[] = [];
  const available = new Set<FieldArea>();
  for (const photo of byKey.values()) {
    const region = fieldArea(photo);
    if (region) available.add(region);
  }
  if (!trail) for (const photo of areaPhotos(photos, area)) {
    const key = photoKey(photo);
    const stop = trailAvailable ? stations.findIndex(station => station.photo === key) : -1;
    entries.push({
      photo, title: photoTitle(photo), story: stories.get(key),
      label: captureTime(photo).slice(0, 16).replace("T", "　"),
      coordinate: [photo.latitude!, photo.longitude!],
      mapHref: `/map?map-photo=${encodeURIComponent(key)}#map-views`,
      note: photo.caption || "",
      crossLink: stop < 0 ? undefined : `/field-notes?stop=${stop}`,
      relatedStop: stop < 0 ? undefined : stop,
    });
  }
  if (trail && trailAvailable) stops.forEach((stop, i) => {
    // Only copy and illustration are editable. GPX anchors always follow the original stations.
    const station = stations[i];
    const photo = station.photo ? byKey.get(station.photo) : undefined;
    entries.push({
      photo, title: station.localTitle || stop.localTitle || station.title || stop.title, story: photo && stories.get(photoKey(photo)),
      label: `${station.title || stop.title}　·　${km(distanceM[stop.trackIndex])} km　·　${elevationM[stop.trackIndex]} m`,
      note: station.note, coordinate: stop.coordinate, crossLink: photo && fieldHref(photo),
      mapHref: mapRouteHref("maclehose-section-2", stop.id),
    });
  });
  const fromPhoto = match ? entries.findIndex(entry => entry.photo === match) : -1;
  const stop = Number(params.get("stop"));
  const start = fromPhoto >= 0 ? fromPhoto : trail && Number.isInteger(stop) && entries[stop] ? stop : 0;
  return { area, available, entries, start, trail };
}

export function FieldReader({ photos, onOpen, storyCoverIds, viewedPhotoId, restoredPhotoId }: ReaderProps) {
  const { stations, areas, trailAvailable, trailTitle, trailIntro } = useContext(AtlasContext);
  // Opening the gallery temporarily replaces the URL with /photos/:slug.
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search));
  const [fromMap] = useState(canReturnToMap);
  const { area, available, entries, start, trail } = useMemo(
    () => collect(photos, storyCoverIds, params, stations, trailAvailable), [photos, storyCoverIds, params, stations, trailAvailable],
  );
  const selection = entries.flatMap(entry => entry.photo ?? []);
  const previousPhoto = useRef(viewedPhotoId ?? restoredPhotoId);
  useEffect(() => {
    const last = previousPhoto.current;
    if (viewedPhotoId) previousPhoto.current = viewedPhotoId;
    if (!last || viewedPhotoId) return;
    const index = entries.findIndex(entry => entry.photo?.id === last || entry.photo?.legacyId === last);
    if (index < 0) return;
    // Wait for browser scroll restoration before aligning the reader to the
    // last print. The mobile details link may be below the next stop threshold.
    const frame = requestAnimationFrame(() => {
      previousPhoto.current = undefined;
      const next = replaceReadingPosition(trail ? { stop: index } : { photo: entries[index].photo! });
      if (next) setParams(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [entries, trail, viewedPhotoId]);
  if (trail && !trailAvailable) return <section className="fn-reader" lang="zh-CN">
    <div className="fn-inner fn-mast"><p role="status">这条路线暂未开放。<a href="/map">返回地图 ↗</a></p></div>
  </section>;
  const mapHref = trail ? mapRouteHref("maclehose-section-2") : "/map";
  function switchArea(area: FieldArea) {
    const next = replaceReadingPosition({ area });
    if (!next) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    setParams(next);
  }
  const toolbar = <div className="fn-toolbar">
    <select aria-label="切换地区和路线" value={area} onChange={event => switchArea(event.currentTarget.value as FieldArea)}>
      {trailAvailable && <option value="maclehose">{trailTitle}</option>}
      {areas.map(({ id, label }) =>
        <option key={id} value={id} disabled={!available.has(id)}>{label}</option>)}
    </select>
    {fromMap && <button type="button" onClick={() => window.history.back()}>← 返回原地图</button>}
    <a href={mapHref}>地图总览 ↗</a>
  </div>;
  return <section className={`fn-reader ${trail ? "fn-trail" : "fn-region"}`} lang="zh-CN">
    <div className="fn-inner">
      <header className="fn-mast">
        <small lang="en">FIELD NOTES　/　{trail ? "MACLEHOSE TRAIL · 02" : "PHOTO LOCATIONS"}</small>
        <h1>{trail ? trailTitle : areas.find(item => item.id === area)?.label ?? fieldAreas[area]}</h1>
      </header>
      <p className="fn-lead">{trail
        ? `${trailIntro}　·　${entries.length} 站　·　累计爬升 ${ascentM} 米。海拔取自 GPX，站点配图与拍摄位置可能不同。`
        : `按拍摄时间排列的 ${entries.length} 张照片。点位来自作品公开坐标，连续点按同一标记可切换照片。`}</p>
      {entries.length ? <div className="fn-spread">
        <ReaderNavigator key={area} entries={entries} trail={trail} start={start}
          overview={!params.has("photo") && !params.has("stop")}>{toolbar}</ReaderNavigator>
        <div className="fn-pages">
          {entries.map(({ title, label, photo, note, story, crossLink, relatedStop }, i) => {
            return <article className="fn-page" key={trail ? stops[i].id : photo!.id}>
              <small>{numberLabel(i)}　/　{label || "拍摄时间未记录"}</small>
              <h2>{title}</h2>
              {photo && <>
                <button type="button" ref={revealOnScroll} aria-label={`放大照片 ${photoTitle(photo)}`}
                  onClick={() => onOpen(photos.indexOf(photo), selection)}>
                  <img src={sizedImageUrl(photo.src, 960)} width={photo.width} height={photo.height}
                    srcSet={imageSrcSet(photo.src, [320, 480, 640, 960, 1400, 1920])}
                    sizes={`(max-width: 800px) min(92vw, ${(52 * photo.width / photo.height).toFixed(2)}svh), min(43vw, 670px, ${(62 * photo.width / photo.height).toFixed(2)}svh)`}
                    loading={i === start ? "eager" : "lazy"} decoding="async" alt={photo.altText || photoTitle(photo)} />
                </button>
                {trail && <small>配图　/　{photoTitle(photo)}</small>}
              </>}
              {note && <p>{note}</p>}
              {photo && <div className="fn-links">
                <a href={photoPath(photo)} onClick={event => {
                  if (!plainClick(event)) return;
                  event.preventDefault();
                  event.currentTarget.focus({ preventScroll: true });
                  onOpen(photos.indexOf(photo), selection);
                }}>照片详情 ↗</a>
                {story && <a href={`/stories/${encodeURIComponent(story)}`}>读手记 ↗</a>}
                {crossLink && <a href={crossLink} onClick={event => {
                  if (!plainClick(event)) return;
                  const next = replaceReadingPosition(relatedStop === undefined ? { photo } : { stop: relatedStop });
                  if (!next) return;
                  event.preventDefault();
                  setParams(next);
                }}>{trail ? "查看实际拍摄点" : "查看关联站点"} ↗</a>}
              </div>}
            </article>;
          })}
        </div>
      </div> : <>
        {toolbar}
        <p role="status">这里尚无公开拍摄点。{trailAvailable && <a href="/field-notes">查看{trailTitle} ↗</a>}</p>
      </>}
    </div>
  </section>;
}
