import { memo, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LocateFixed, Maximize, Minus, Plus } from "lucide-react";
import { atlasTileSources } from "../../lib/mapTileSources";
import { mobileReaderQuery } from "../../lib/usePageSwipe";
import type { ReaderEntry } from "./FieldReader";
import { extent, placeStops, project, trailView, type Obstacle, type Point } from "./readerMapLayout";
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
const path = track.map(project);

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
  const [{ width, height, mobile, obstacles }, setSize] = useState({
    width: 0, height: 0, mobile: false, obstacles: [] as Obstacle[],
  });
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const node = box.current!;
    const screen = window.matchMedia(mobileReaderQuery);
    const overlays = Array.from(node.querySelectorAll<HTMLElement>(".fn-key, .fn-controls, .fn-credit, .fn-coords"));
    function resize() {
      const obstacles = overlays.filter(el => el.offsetWidth).map(el => ({
        left: el.offsetLeft, top: el.offsetTop, right: el.offsetLeft + el.offsetWidth, bottom: el.offsetTop + el.offsetHeight,
      }));
      setSize({ width: node.clientWidth, height: node.clientHeight, mobile: screen.matches, obstacles });
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    overlays.forEach(el => observer.observe(el));
    screen.addEventListener("change", resize);
    return () => {
      observer.disconnect();
      screen.removeEventListener("change", resize);
    };
  }, []);

  const points = useMemo(() => entries.map(entry => project(entry.coordinate)), [entries]);
  const trail = !!sample;
  const distances = sample && routeDistances(sample.metres);
  const bounds = useMemo(() => extent(trail ? path : points), [points, trail]);
  const fit = clamp(Math.floor(Math.log2(Math.min(
    Math.max(60, width - 70) / Math.max(bounds.width, 1e-6),
    Math.max(56, height - (trail && height < 255 ? 96 : 124)) / Math.max(bounds.height, 1e-6),
  ) / 256)), 8, 17);
  const phone = mobile && trail ? trailView(width, height, bounds) : null;
  const follow = phone?.follow ?? fit + 1;
  const level = overview ? phone?.overview ?? fit : clamp(follow + offset, phone?.first ?? 8, 18);
  const z = Math.round(level);
  const tileScale = 2 ** (level - z);
  const tileSize = 256 * tileScale;
  const scale = 256 * 2 ** level;
  const x = bounds.x * scale, y = bounds.y * scale;
  const coordinate = sample?.coordinate ?? entries[current].coordinate;
  const cursor = project(coordinate);
  const center = overview ? bounds : cursor;
  const viewLeft = center.x * scale - width / 2 + (phone && overview ? phone.shift : 0);
  // Keep the attribution clear of the last few stations on short screens.
  const viewTop = center.y * scale - (height - 20) / 2;
  const line = useMemo(() => trail ? path.map(point =>
    `${(point.x * scale - x).toFixed(2)},${(point.y * scale - y).toFixed(2)}`).join(" ") : "", [trail, scale, x, y]);
  const separate = !!phone && (overview || level < 13);
  const groups = useMemo(() => separate ? points.map((p, i) => ({ ...p, ids: [i] }))
    : cluster(points, current, scale), [points, current, scale, separate]);
  const labels = useMemo(() => separate && placeStops(
    points.map(p => ({ x: p.x * scale - viewLeft, y: p.y * scale - viewTop })), width, height, obstacles,
  ), [separate, points, scale, viewLeft, viewTop, width, height, obstacles]);

  function zoom(step: number) {
    if (phone && step < 0 && (overview || level === phone.first)) {
      setOffset(0);
      onMode(true);
      return;
    }
    const next = phone && overview ? phone.first : z + step;
    setOffset(clamp(next, 8, 18) - follow);
    onMode(false);
  }

  // Step through native tile levels around the reading cursor. A single finger
  // always scrolls the story, including when it starts on a map marker.
  const pinchZoom = useEffectEvent(zoom);
  useLayoutEffect(() => {
    if (!mobile) return;
    const node = box.current!;
    let span = 0;
    function pinch(event: TouchEvent) {
      const [a, b] = event.touches;
      if (event.touches.length !== 2 || !node.contains(a.target as Node) || !node.contains(b.target as Node)) {
        span = 0;
        return;
      }
      if (event.cancelable) event.preventDefault();
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!span) span = distance;
      if (distance > span * 1.5 || distance < span / 1.5) {
        pinchZoom(distance > span ? 1 : -1);
        span = distance;
      }
    }
    node.addEventListener("touchstart", pinch, { passive: false });
    node.addEventListener("touchmove", pinch, { passive: false });
    node.addEventListener("touchend", pinch);
    node.addEventListener("touchcancel", pinch);
    return () => {
      node.removeEventListener("touchstart", pinch);
      node.removeEventListener("touchmove", pinch);
      node.removeEventListener("touchend", pinch);
      node.removeEventListener("touchcancel", pinch);
    };
  }, [mobile]);

  return <div ref={box} className="fn-map" role="region" aria-label={trail ? "路线地图" : "照片地图"}>
    {width > 0 && <div className="fn-world" key={z}
      style={{ transform: `translate3d(${x - viewLeft}px,${y - viewTop}px,0)` }}>
      <div style={{ transform: `scale(${tileScale})`, transformOrigin: "0 0" }}>
        <Tiles z={z} x={x / tileScale} y={y / tileScale}
          left={Math.floor(viewLeft / tileSize)} top={Math.floor(viewTop / tileSize)}
          right={Math.ceil((viewLeft + width) / tileSize)} bottom={Math.ceil((viewTop + height) / tileSize)} />
      </div>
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
          const label = labels ? labels[i] : { x: 0, y: 0 };
          if (!label) return null;
          const radius = mobile ? 13 : 17;
          const right = px + radius + (count > 1 ? 10 : 0);
          if (!labels && (px < radius || right > width || py < radius + 4 || py + radius > height ||
            obstacles.some(rect => px - radius < rect.right && right > rect.left &&
            py - radius - 4 < rect.bottom && py + radius > rect.top))) return null;
          return <button type="button" key={i} style={{ left: cx - x + label.x, top: cy - y + label.y }}
            data-count={count > 1 ? count : undefined} aria-current={active}
            aria-label={`${count > 1 ? "同区 " + count + (trail ? " 站，" : " 张，") : ""}查看 ${entries[next].title}`}
            onClick={() => onJump(next)}>
            {numberLabel(i)}
            {(label.x !== 0 || label.y !== 0) && <i style={{
              width: Math.hypot(label.x, label.y) - 11,
              transform: `rotate(${Math.atan2(-label.y, -label.x)}rad) translateX(11px)`,
            }} />}
          </button>;
        })}
      </div>
    </div>}
    {distances && <div className="fn-key">
      <span>已走 <b>{distances.travelled} km</b></span>
      <span>余程 <b>{distances.remaining} km</b></span>
    </div>}
    <div className="fn-controls" role="group" aria-label="地图视图">
      <button type="button" className="fn-overview" title={overview ? "跟随当前阅读位置" : "查看全部站点"}
        onClick={() => { setOffset(0); onMode(!overview); }}>
        {overview ? <LocateFixed size={16} aria-hidden="true" /> : <Maximize size={15} aria-hidden="true" />}
        {overview ? "跟随" : "总览"}
      </button>
      <button type="button" aria-label="放大" disabled={z >= 18} onClick={() => zoom(1)}><Plus size={18} aria-hidden="true" /></button>
      <button type="button" aria-label="缩小" disabled={phone ? overview : z <= 8} onClick={() => zoom(-1)}><Minus size={18} aria-hidden="true" /></button>
    </div>
    <a className="fn-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
      © OpenStreetMap contributors
    </a>
    <small className="fn-coords">{coordinate[0].toFixed(5)}° N　{coordinate[1].toFixed(5)}° E</small>
    <span className="fn-basemap">部分底图未加载</span>
  </div>;
}
