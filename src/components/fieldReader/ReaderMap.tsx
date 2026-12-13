import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LocateFixed, Maximize, Minus, Plus } from "lucide-react";
import type { RouteCoordinate } from "../../data/storyRoutes";
import { atlasTileSources } from "../../lib/mapTileSources";
import type { ReaderEntry } from "./FieldReader";
import { clamp, numberLabel, routeDistances, track, type TrackSample } from "./track";

type MapProps = {
  entries: ReaderEntry[];
  sample: TrackSample | null;
  current: number;
  overview: boolean;
  onMode: (overview: boolean) => void;
  onJump: (index: number) => void;
};

// Project once into Web Mercator. At a fixed zoom, scrolling translates the
// existing picture and updates only the track cursor and progress stroke.
function project([lat, lng]: RouteCoordinate) {
  return { x: (lng + 180) / 360, y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 };
}
const path = track.map(project);
type Point = ReturnType<typeof project>;
function extent(points: Point[]) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const west = Math.min(...xs), east = Math.max(...xs), north = Math.min(...ys), south = Math.max(...ys);
  return { x: (west + east) / 2, y: (north + south) / 2, width: east - west, height: south - north };
}

function tileURL(source: number, z: number, x: number, y: number) {
  return atlasTileSources[source].url.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
}

const Tiles = memo(function Tiles({ z, left, right, top, bottom, x, y }: {
  z: number; left: number; right: number; top: number; bottom: number; x: number; y: number;
}) {
  const tiles = [];
  for (let tx = left; tx < right; tx++) for (let ty = top; ty < bottom; ty++) {
    const fallback = tileURL(1, z, tx, ty);
    tiles.push(<img className="fn-tile" key={`${z}/${tx}/${ty}`} alt="" draggable={false}
      width={256} height={256} style={{ left: tx * 256 - x, top: ty * 256 - y }}
      referrerPolicy="strict-origin-when-cross-origin" src={tileURL(0, z, tx, ty)}
      onError={event => {
        const tile = event.currentTarget;
        if (tile.src === fallback) tile.hidden = true;
        else tile.src = fallback;
      }} />);
  }
  return <>{tiles}</>;
});

function cluster(points: Point[], current: number, zoom: number) {
  const groups: (Point & { ids: number[] })[] = [];
  for (const i of [current, ...points.map((_, j) => j).filter(j => j !== current)]) {
    const point = points[i];
    const group = groups.find(p => Math.hypot(p.x - point.x, p.y - point.y) * zoom < 38);
    if (group) group.ids.push(i);
    else groups.push({ ...point, ids: [i] });
  }
  return groups;
}

export function ReaderMap({ entries, current, sample, overview, onMode, onJump }: MapProps) {
  const box = useRef<HTMLDivElement>(null);
  const [{ width, height, obstacles }, setSize] = useState({
    width: 0, height: 0, obstacles: [] as { left: number; top: number; right: number; bottom: number }[],
  });
  const [offset, setOffset] = useState(1);
  useLayoutEffect(() => {
    const node = box.current!;
    const overlays = Array.from(node.querySelectorAll<HTMLElement>(".fn-key, .fn-controls, .fn-credit, .fn-coords, .fn-station"));
    function resize() {
      const obstacles = overlays.filter(el => el.offsetWidth).map(el => ({
        left: el.offsetLeft, top: el.offsetTop, right: el.offsetLeft + el.offsetWidth, bottom: el.offsetTop + el.offsetHeight,
      }));
      setSize({ width: node.clientWidth, height: node.clientHeight, obstacles });
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    overlays.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const points = useMemo(() => entries.map(entry => project(entry.coordinate)), [entries]);
  const trail = !!sample;
  const distances = sample && routeDistances(sample.metres);
  const bounds = useMemo(() => extent(trail ? path : points), [points, trail]);
  const fit = clamp(Math.floor(Math.log2(Math.min(
    Math.max(60, width - 70) / Math.max(bounds.width, 1e-6),
    Math.max(56, height - (trail && height < 255 ? 96 : 124)) / Math.max(bounds.height, 1e-6),
  ) / 256)), 8, 17);
  const z = clamp(fit + (overview ? 0 : offset), 8, 18);
  const scale = 256 * 2 ** z;
  const x = bounds.x * scale, y = bounds.y * scale;
  const coordinate = sample?.coordinate ?? entries[current].coordinate;
  const cursor = project(coordinate);
  const center = overview ? bounds : cursor;
  const viewLeft = center.x * scale - width / 2;
  // Keep the attribution clear of the last few stations on short screens.
  const viewTop = center.y * scale - (height - 20) / 2;
  const line = useMemo(() => trail ? path.map(point =>
    `${(point.x * scale - x).toFixed(2)},${(point.y * scale - y).toFixed(2)}`).join(" ") : "", [trail, scale, x, y]);
  const groups = useMemo(() => cluster(points, current, scale), [points, current, scale]);

  function zoom(step: number) {
    setOffset(z - fit + step);
    onMode(false);
  }

  return <div ref={box} className="fn-map" role="region" aria-label="照片地图">
    {width > 0 && <div className="fn-world" key={z}
      style={{ transform: `translate3d(${x - viewLeft}px,${y - viewTop}px,0)` }}>
      <Tiles z={z} x={x} y={y} left={Math.floor(viewLeft / 256)} top={Math.floor(viewTop / 256)}
        right={Math.ceil((viewLeft + width) / 256)} bottom={Math.ceil((viewTop + height) / 256)} />
      {sample && <>
        <svg width="1" height="1" aria-hidden="true">
          <polyline className="fn-outline" points={line} />
          <polyline className="fn-remaining" points={line} />
          <polyline className="fn-travelled" points={line} pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - sample.progress} />
        </svg>
        <i className="fn-pin" style={{ transform: `translate3d(${cursor.x * scale - x}px,${cursor.y * scale - y}px,0)` }} />
      </>}
      <div className="fn-labels">
        {groups.map(group => {
          const i = group.ids[0];
          const active = i === current;
          const next = active ? group.ids.find(id => id > current) ?? group.ids[1] ?? current : i;
          const count = group.ids.length;
          const cx = group.x * scale, cy = group.y * scale;
          const px = cx - viewLeft, py = cy - viewTop;
          const right = px + (count > 1 ? 27 : 17);
          if (px < 17 || right > width || py < 21 || py + 17 > height) return null;
          if (obstacles.some(rect => px - 17 < rect.right && right > rect.left &&
            py - 21 < rect.bottom && py + 17 > rect.top)) return null;
          return <button type="button" key={i} style={{ left: cx - x, top: cy - y }}
            data-count={count > 1 ? count : undefined} aria-current={active}
            aria-label={`${count > 1 ? "同区 " + count + (trail ? " 站，" : " 张，") : ""}查看 ${entries[next].title}`}
            onClick={() => onJump(next)}>{numberLabel(i)}</button>;
        })}
      </div>
    </div>}
    <a className="fn-station" href={entries[current].mapHref} aria-live="polite"
      aria-label={`在地图上查看${entries[current].title}`}>
      <b>{numberLabel(current)}<span> / {entries.length.toString().padStart(2, "0")}</span></b>
      {trail && entries[current].title} ↗
    </a>
    {distances && <div className="fn-key">
      <span>已走 <b>{distances.travelled} km</b></span>
      <span>余程 <b>{distances.remaining} km</b></span>
    </div>}
    <div className="fn-controls" role="group" aria-label="地图视图">
      <button type="button" className="fn-overview" title={overview ? "跟随当前阅读位置" : "查看全部站点"}
        onClick={() => { setOffset(1); onMode(!overview); }}>
        {overview ? <LocateFixed size={16} aria-hidden="true" /> : <Maximize size={15} aria-hidden="true" />}
        {overview ? "跟随" : "总览"}
      </button>
      <button type="button" aria-label="放大" disabled={z >= 18} onClick={() => zoom(1)}><Plus size={18} aria-hidden="true" /></button>
      <button type="button" aria-label="缩小" disabled={z <= 8} onClick={() => zoom(-1)}><Minus size={18} aria-hidden="true" /></button>
    </div>
    <a className="fn-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
      © OpenStreetMap contributors
    </a>
    <small className="fn-coords">{coordinate[0].toFixed(5)}° N　{coordinate[1].toFixed(5)}° E</small>
    <span className="fn-basemap">部分底图未加载</span>
  </div>;
}
