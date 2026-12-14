import { useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, BookOpen, ChevronDown, MapPin, Route } from "lucide-react";
import type { Photo } from "../../data/photos";
import type { RouteCoordinate } from "../../data/storyRoutes";
import type { AtlasSettings } from "../../lib/atlasSettings";
import { AtlasContext } from "../../lib/useGalleryFeatures";
import { sizedImageUrl } from "../../lib/imageUrl";
import { mapRouteHref } from "../../lib/mapRoutes";
import { routeStoryHref, trailId } from "../../lib/routeStoryLinks";
import { isSanityConfigured } from "../../lib/sanity";
import { photoSlug } from "../../lib/routes";
import { ReaderPrint } from "./ReaderPrint";
import { areaPhotos, captureTime, fieldArea, fieldAreas, photoKey, stationPhotos, type FieldArea } from "./locations";
import { readerBackTarget, readerPhotoReturn, replaceReadingPosition } from "./readerHistory";
import { ascentM, distanceM, elevationM, km, numberLabel, stops, total } from "./track";
import { ReaderNavigator } from "./ReaderNavigator";
import "./fieldReader.css";

type ReaderProps = {
  photos: Photo[];
  photosFailed?: boolean;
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
  photos: Photo[];
  time?: string;
  routeNote?: string;
  relatedStop?: number;
};

function photoTitle(photo: Photo) {
  return photo.title || photo.filename;
}

function plainClick(event: MouseEvent<HTMLAnchorElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function ChapterHeading({ entry, index }: { entry: ReaderEntry; index: number }) {
  const point = stops[index].trackIndex;
  const { title, label, time, note, routeNote } = entry;
  return <>
    <header className="fn-chapter">
      <div className="fn-kicker">
        <small>第 {numberLabel(index)} 站{time && <span>{time}</span>}</small>
        <small>{km(distanceM[point])} km　·　海拔 {elevationM[point]} m</small>
      </div>
      <h2>{title}{label !== title && <em>{label}</em>}</h2>
    </header>
    <div className="fn-walk-note">
      <p>{note}</p>
      {routeNote && routeNote !== note && <p className="fn-translation">{routeNote}</p>}
    </div>
  </>;
}

// The map may share an image between records. Only the actual story cover
// may offer its story link. Disambiguate shared legacy URLs by document ID.
function collect(photos: Photo[], storyCoverIds: string[] | undefined, params: URLSearchParams,
  stations: AtlasSettings["stations"], trailAvailable: boolean) {
  const covers = storyCoverIds && new Set(storyCoverIds);
  const stories = new Map<string, string>();
  const links = new Map<string, string>();
  const byKey = new Map<string, Photo>();
  for (const photo of photos) {
    const key = photoKey(photo);
    if (!byKey.has(key) || fieldArea(photo)) byKey.set(key, photo);
    if (covers?.has(photo.id)) {
      const slug = photoSlug(photo);
      const previous = links.get(slug);
      if (previous) stories.set(previous, previous);
      stories.set(photo.id, previous ? photo.id : slug);
      links.set(slug, photo.id);
    }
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
    const stop = trailAvailable ? stations.findIndex(station => station.photo === key || station.extraPhotos?.includes(key)) : -1;
    entries.push({
      photos: [photo], title: photoTitle(photo),
      label: captureTime(photo).slice(0, 16).replace("T", "　"),
      coordinate: [photo.latitude!, photo.longitude!],
      mapHref: `/map?map-photo=${encodeURIComponent(key)}#map-views`,
      note: photo.caption || "",
      relatedStop: stop < 0 ? undefined : stop,
    });
  }
  if (trail && trailAvailable) stops.forEach((stop, i) => {
    // Editorial times describe the walk. Distance and altitude come from the GPX.
    const station = stations[i];
    entries.push({
      photos: stationPhotos(station, byKey), title: station.localTitle || stop.localTitle || station.title || stop.title,
      label: station.title || stop.title, note: station.note, coordinate: stop.coordinate,
      time: isSanityConfigured() ? station.time : stop.time,
      routeNote: isSanityConfigured() ? station.routeNote : stop.note,
      mapHref: mapRouteHref(trailId, stop.id),
    });
  });
  const fromPhoto = match ? entries.findIndex(entry => entry.photos.includes(match)) : -1;
  const stop = Number(params.get("stop"));
  const start = fromPhoto >= 0 ? fromPhoto : trail && Number.isInteger(stop) && entries[stop] ? stop : 0;
  const selection = [...new Set(entries.flatMap(entry => entry.photos))];
  return { area, available, entries, start, trail, stories, selection };
}

export function FieldReader({ photos, photosFailed, onOpen, storyCoverIds, viewedPhotoId, restoredPhotoId }: ReaderProps) {
  const { stations, areas, trailAvailable, trailTitle, trailIntro } = useContext(AtlasContext);
  // Opening the gallery temporarily replaces the URL with /photos/:slug.
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search));
  const [backTarget] = useState(readerBackTarget);
  const { area, available, entries, start, trail, stories, selection } = useMemo(
    () => collect(photos, storyCoverIds, params, stations, trailAvailable), [photos, storyCoverIds, params, stations, trailAvailable],
  );
  const [selected, setSelected] = useState<Record<string, string>>({});
  const previousPhoto = useRef(viewedPhotoId ?? restoredPhotoId);
  const openedAt = useRef<number | undefined>(undefined);
  useEffect(() => {
    const last = previousPhoto.current;
    if (viewedPhotoId) previousPhoto.current = viewedPhotoId;
    if (!last || viewedPhotoId) return;
    const destination = readerPhotoReturn(entries, last, openedAt.current);
    if (!destination) return;
    // Let browser scroll restoration finish before aligning to the last print.
    const frame = requestAnimationFrame(() => {
      previousPhoto.current = undefined;
      openedAt.current = undefined;
      const { index, photo, keepPosition } = destination;
      if (trail && entries[index].photos.length > 1) setSelected(items => ({ ...items, [stops[index].id]: photo.id }));
      // Rebuilding entries would snap the reader back to the chapter heading.
      if (keepPosition) return;
      const next = replaceReadingPosition(trail ? { stop: index } : { photo });
      if (next) setParams(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [entries, trail, viewedPhotoId]);
  if (trail && !trailAvailable) return <section className="fn-reader" lang="zh-CN">
    <div className="fn-inner fn-mast"><p role="status">这条路线暂未开放。<a href="/map">返回地图 ↗</a></p></div>
  </section>;
  const mapHref = trail ? mapRouteHref(trailId) : "/map";
  function switchArea(area: FieldArea) {
    const next = replaceReadingPosition({ area });
    if (!next) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    setParams(next);
  }
  const toolbar = <>
    <label className="fn-picker">
      {trail ? <Route size={17} aria-hidden="true" /> : <MapPin size={17} aria-hidden="true" />}
      <select aria-label="切换地区和路线" value={area} onChange={event => switchArea(event.currentTarget.value as FieldArea)}>
        {trailAvailable && <option value="maclehose">{trailTitle}</option>}
        {areas.map(({ id, label }) =>
          <option key={id} value={id} disabled={!available.has(id)}>{label}</option>)}
      </select>
      <ChevronDown size={16} aria-hidden="true" />
    </label>
    {backTarget ? <button type="button" className={backTarget === "map" ? "fn-map-back" : undefined}
      onClick={() => window.history.back()}>← {backTarget === "map" ? "返回原地图" : "返回照片"}</button>
      : <a className={trail ? "fn-map-back" : undefined} href={mapHref}>地图总览 <ArrowUpRight size={16} aria-hidden="true" /></a>}
  </>;
  return <section className={`fn-reader ${trail ? "fn-trail" : "fn-region"}`} lang="zh-CN">
    <div className="fn-inner">
      {trail ? <header className="fn-mast fn-route-mast">
        <div>
          <small>路线故事 <span lang="en">MACLEHOSE TRAIL　/　02</span></small>
          <h1>{trailTitle}</h1>
          <p>{trailIntro}</p>
        </div>
        <dl>
          <div><dt>全程</dt><dd>{km(total)} <span>km</span></dd></div>
          <div><dt>累计爬升</dt><dd>{ascentM.toLocaleString("en-US")} <span>m</span></dd></div>
          <div><dt>沿途站点</dt><dd>{entries.length} <span>站</span></dd></div>
        </dl>
      </header> : <>
        <header className="fn-mast">
          <small lang="en">FIELD NOTES　/　PHOTO LOCATIONS</small>
          <h1>{areas.find(item => item.id === area)?.label ?? fieldAreas[area]}</h1>
        </header>
        <p className="fn-lead">按拍摄时间排列的 {entries.length} 张照片。点位来自作品公开坐标，连续点按同一标记可切换照片。</p>
      </>}
      {entries.length ? <div className="fn-spread">
        <ReaderNavigator key={area} entries={entries} trail={trail} start={start} toolbar={toolbar}
          overview={!params.has("photo") && !params.has("stop")}>
          {entries.map((entry, i) => {
            const { title, label, photos: prints, note, relatedStop } = entry;
            const key = trail ? stops[i].id : prints[0].id;
            const photo = prints.find(item => item.id === selected[key]) ?? prints[0];
            const story = photo && stories.get(photo.id);
            return <article className="fn-page" key={key}>
              {trail ? <ChapterHeading entry={entry} index={i} /> : <>
                <small>{numberLabel(i)}　/　{label || "拍摄时间未记录"}</small>
                <h2>{title}</h2>
              </>}
              {trail && photosFailed && i === start && <p role="status">照片加载失败。<a href={routeStoryHref(trailId, stops[i].id)}>重新加载 ↗</a></p>}
              {photo && <ReaderPrint key={photo.src} photo={photo} trail={trail} priority={i === start}
                onOpen={() => {
                  openedAt.current = i;
                  onOpen(photos.indexOf(photo), selection);
                }} />}
              <div className="fn-photo-info">
                {photo && prints.length > 1 && <div className="fn-plates" role="group" aria-label={`${title}的照片`}>
                  {prints.map(item => <button type="button" key={item.id} aria-pressed={photo === item}
                    onClick={() => setSelected(previous => ({ ...previous, [key]: item.id }))}>
                    <img src={sizedImageUrl(item.src, 180)} alt={photoTitle(item)} width="72" height="54" loading="lazy" />
                  </button>)}
                </div>}
                {trail && photo && <div className="fn-caption">
                  <small>配图　/　{photoTitle(photo)}</small>
                  {photo.caption && photo.caption !== note && photo.caption !== photo.title && <p>{photo.caption}</p>}
                </div>}
                {!trail && note && <p>{note}</p>}
                {(story || relatedStop !== undefined) && <div className="fn-links">
                  {story && <a href={`/stories/${encodeURIComponent(story)}`} onClick={event => {
                    if (plainClick(event)) replaceReadingPosition(trail ? { stop: i } : { photo });
                  }}><BookOpen size={16} aria-hidden="true" />读手记</a>}
                  {relatedStop !== undefined && <a href={routeStoryHref(trailId, stops[relatedStop].id)} onClick={event => {
                    // Give the linked station its own history entry, so Back
                    // restores this photo and Forward reopens the station.
                    if (plainClick(event)) replaceReadingPosition({ photo });
                  }}><Route size={16} aria-hidden="true" />查看关联站点</a>}
                </div>}
              </div>
            </article>;
          })}
          {trail && <footer className="fn-colophon">
            <p>里程与海拔取自 GPX 轨迹。时刻为行程记录，配图的拍摄时间与地点可能与站点不同。</p>
            <a href={entries.at(-1)!.mapHref} onClick={event => {
              if (!plainClick(event)) return;
              event.preventDefault();
              window.location.replace(event.currentTarget.href);
            }}>返回路线地图 <ArrowUpRight size={16} aria-hidden="true" /></a>
          </footer>}
        </ReaderNavigator>
      </div> : <>
        <div className="fn-toolbar">{toolbar}</div>
        <p role="status">这里尚无公开拍摄点。{trailAvailable && <a href="/field-notes">查看{trailTitle} ↗</a>}</p>
      </>}
    </div>
  </section>;
}
