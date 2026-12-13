import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { LightClockSettings } from "../../lib/galleryFeatures";
import { imageSrcSet, sizedImageUrl } from "../../lib/imageUrl";
import { revealDetailOnScroll } from "../../lib/revealOnScroll";
import { GalleryThumbnail, GalleryThumbnailsPaused, ScheduleVisiblePhotos } from "../GalleryThumbnail";
import { large, thumb, type Frame, type OpenFrame } from "./catalog";
import sunData from "./sun-data.json";
import "./lightClock.css";

const dusk = 1113;
const stops = [
  [358, "晨曦", "#a3aedc", "#191e2a"],
  [780, "日间", "#eee6ba", "#19252b"],
  [1050, "斜阳", "#ffc586", "#302016"],
  [dusk, "暮色", "#ffb197", "#251d28"],
  [1270, "入夜", "#b1cbef", "#101827"],
] as const;
const pad = (n: number) => String(n).padStart(2, "0");
const minute = (photo: Frame) => Number(photo.at.slice(11, 13)) * 60 + Number(photo.at.slice(14, 16));

const durationMs = 60_000;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function timeLabel(seconds: number) {
  const n = Math.round(seconds / 60);
  return pad(Math.floor(n / 60)) + ":" + pad(n % 60);
}

function phase(at: number, [dawnStart, dawnEnd, rise, set, duskStart, duskEnd]: number[]) {
  if ((at >= dawnStart && at <= dawnEnd) || (at >= duskStart && at <= duskEnd)) return "蓝调";
  if (at < dawnStart || at > duskEnd) return "夜间";
  if (at < rise) return "日出前";
  if (at > set) return "日落后";
  if (set - at <= 3600) return "日落前一小时";
  return "日间";
}

// The public snapshot holds precomputed UTC+8 solar windows, not coordinates.
// Check both the asset and day so edits cannot silently change the location match.
const windows: Record<string, { day: string; times: number[]; source: string }> = sunData;

function clockModel(dated: Frame[], curated: string[]) {
  const frames = [...dated].sort((a, b) => a.at.slice(11).localeCompare(b.at.slice(11)));
  const byHash = new Map(frames.map((photo, i) => [photo.hash, i]));
  const minutes = frames.map(minute);
  const first = minutes[0], last = minutes[minutes.length - 1];
  const span = Math.max(1, last - first);
  function closestFrame(time: number, skip?: Set<number>) {
    return minutes.reduce((best, m, i) => {
      if (skip?.has(i)) return best;
      return best < 0 || Math.abs(m - time) < Math.abs(minutes[best] - time) ? i : best;
    }, -1);
  }

  // Keep valid picks. An empty or no longer playable reel samples the day.
  const picks = curated.map(hash => byHash.get(hash));
  const indices = new Set(picks.filter(i => i !== undefined));
  const slots = indices.size < 2 ? 20 : picks.length;
  for (let i = 0; i < slots && indices.size < Math.min(slots, frames.length); i++) {
    if (picks[i] === undefined) indices.add(closestFrame(first + span * i / (slots - 1), indices));
  }
  const reel = [...indices].sort((a, b) => a - b);
  const sunlight = frames.flatMap((photo, index) => {
    if (photo.photo.coordinateVisibility === "private") return [];
    const row = windows[photo.hash];
    if (!row || row.day !== photo.at.slice(0, 10)) return [];
    const at = minutes[index] * 60 + Number(photo.at.slice(17, 19));
    return [{ photo, index, ...row, phase: phase(at, row.times), at }];
  });
  const filters = ["", "日出前", "日间", "日落前一小时", "日落后", "蓝调", "夜间"]
    .map(name => ({ name, rows: name ? sunlight.filter(row => row.phase === name) : sunlight }))
    .filter(filter => filter.rows.length);
  return { frames, byHash, minutes, first, last, span, closestFrame, reel, filters };
}
type Clock = ReturnType<typeof clockModel>;

function reading(row: Clock["filters"][number]["rows"][number]) {
  const difference = row.at - row.times[3];
  const total = Math.round(Math.abs(difference) / 60);
  const duration = [
    total >= 60 ? Math.floor(total / 60) + " 小时" : "",
    total % 60 ? total % 60 + " 分钟" : "",
  ].filter(Boolean).join(" ");
  const relative = total === 0 ? "接近日落" : (difference < 0 ? "距日落 " : "日落已过 ") + duration;
  const source = row.source === "exif" ? "EXIF 定位" : "公开位置";
  return row.day + "　" + source + "　·　" + row.phase + "　·　" + relative;
}

const ClockThumbnail = memo(function ClockThumbnail({ frame, solar }: { frame: Frame; solar?: boolean }) {
  const { src } = frame.photo;
  return (
    <GalleryThumbnail src={sizedImageUrl(src, 320)} srcSet={imageSrcSet(src, [160, 320, 480])}
      sizes={solar ? "clamp(75px, 7.7vw, 142px)" : "(max-width: 850px) 25vw, 12.5vw"}
      alt={frame.title} loading="lazy" decoding="async" fetchPriority="low" />
  );
});

const SolarPanel = memo(function SolarPanel({ filters, index, select }: {
  filters: Clock["filters"]; index: number; select: (i: number) => void;
}) {
  const [phaseName, setPhaseName] = useState("");
  const filter = filters.find(item => item.name === phaseName) ?? filters[0];
  const prints = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const row = filters[0]?.rows.find(item => item.index === index);

  useLayoutEffect(() => {
    // Scroll only the strip, keeping the clock and its slider in the same position.
    const strip = prints.current;
    const button = active.current;
    if (!strip || !button) return;
    const { left, right } = strip.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    if (box.left < left || box.right > right) strip.scrollLeft += (box.left + box.right - left - right) / 2;
  }, [index, filter]);

  if (!filter) return null;
  const [a, b, rise, set, c, d] = row?.times ?? [];
  return (
    <section className="qt-solar" aria-label="拍摄地日照">
      <div className="sun-row">
        <h2 ref={revealDetailOnScroll}>拍摄地日照</h2>
        <p className="sun-reading" aria-live="polite">
          {row ? reading(row) : "本张仅显示相机时间。选择下方照片查看拍摄地的日出、日落与蓝调。"}
        </p>
        <details>
          <summary>计算说明</summary>
          <p>上方日月轨迹按相机时间示意。这里使用照片的公开 EXIF 定位或已发布的位置记录，配合原图拍摄时刻，按北京时间（UTC+8）估算。根据 NOAA 太阳位置公式，日出日落取太阳中心高度 −0.833°，蓝调取 −6° 至 −4°。时刻取整到分钟，未校正山体遮挡、天气、海拔或相机时钟误差。</p>
        </details>
      </div>
      <div className="sun-filters" role="group" aria-label="按日照筛选">
        {filters.map(item => (
          <button key={item.name} type="button" data-phase={item.name} aria-pressed={item === filter}
            onClick={() => {
              if (prints.current) prints.current.scrollLeft = 0;
              setPhaseName(item.name);
              select(item.rows[0].index);
            }}>
            {item.name || "全部定位"} {item.rows.length}
          </button>
        ))}
      </div>
      <div ref={prints} className="sun-prints" role="group" aria-label="有定位的作品">
        {filter.rows.map(({ photo, index: i }) => (
          <button key={photo.hash} type="button" data-id={photo.hash} ref={i === index ? active : null}
            title={photo.title} aria-label={photo.title + " " + photo.at.slice(11, 16)} aria-pressed={i === index} onClick={() => select(i)}>
            <ClockThumbnail frame={photo} solar />
            {photo.at.slice(11, 16)}
          </button>
        ))}
      </div>
      {row && (
        <div className="sun-metrics">
          <span ref={revealDetailOnScroll}>清晨蓝调<strong>{timeLabel(a)} – {timeLabel(b)}</strong></span>
          <span ref={revealDetailOnScroll}>日出<strong>{timeLabel(rise)}</strong></span>
          <span ref={revealDetailOnScroll}>日落<strong>{timeLabel(set)}</strong></span>
          <span ref={revealDetailOnScroll}>傍晚蓝调<strong>{timeLabel(c)} – {timeLabel(d)}</strong></span>
        </div>
      )}
    </section>
  );
});

function useReel(show: (i: number) => void, reel: number[]) {
  const stage = useRef<HTMLElement>(null);
  const progress = useRef<SVGCircleElement>(null);
  const elapsed = useRef(0);
  const [status, setStatus] = useState<"idle" | "playing" | "paused">("idle");
  const playing = status === "playing";
  const pause = useCallback(() => setStatus(value => value === "playing" ? "paused" : value), []);
  const stop = useCallback(() => {
    elapsed.current = 0;
    if (progress.current) progress.current.style.strokeDashoffset = "1";
    setStatus("idle");
  }, []);

  useEffect(() => {
    if (!playing) return;
    // Use wall-clock elapsed time so a slow decode does not stretch the minute.
    const started = performance.now() - elapsed.current;
    let timer: number;
    function advance() {
      elapsed.current = performance.now() - started;
      if (elapsed.current >= durationMs) return stop();
      const fraction = elapsed.current / durationMs;
      show(reel[Math.floor(fraction * reel.length)]);
      if (progress.current) progress.current.style.strokeDashoffset = String(1 - fraction);
      timer = window.setTimeout(advance, reduced() ? 500 : 200);
    }
    advance();
    const visibility = () => { if (document.hidden) pause(); };
    const observer = window.IntersectionObserver && new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting) pause();
    });
    if (stage.current) observer?.observe(stage.current);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pause);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
    };
  }, [playing, pause, show, stop, reel]);

  const control = (
    <button type="button" className="light-play" aria-pressed={playing}
      onClick={() => playing ? pause() : setStatus("playing")}>
      <svg width="44" height="44" viewBox="0 0 44 44" fill="none" aria-hidden="true">
        <circle cx="22" cy="22" r="20" stroke="currentColor" strokeOpacity=".5" />
        <circle ref={progress} className="light-progress" cx="22" cy="22" r="20" strokeWidth="2" stroke="currentColor"
          pathLength="1" strokeDasharray="1" strokeDashoffset="1" transform="rotate(-90 22 22)" />
        <path className="light-on" d="M18 15V29L30 22Z" fill="currentColor" />
        <path className="light-off" d="M19 16V28 M25 16V28" stroke="currentColor" strokeWidth="2.6" />
      </svg>
      <span>{playing ? "暂停放映" : status === "paused" ? "继续放映" : "一分钟放映"}</span>
    </button>
  );
  return { stage, control, playing, pause, stop };
}

function ClockFrame({ photo, playing, open }: { photo: Frame; playing: boolean; open: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const isPlaying = useEffectEvent(() => playing);
  useEffect(() => {
    const frame = button.current!;
    let active = true;
    let timer: number;
    let fade: Animation | undefined;
    let high: HTMLImageElement | undefined;
    const selectedAt = performance.now();
    const { avif, fallback } = large(photo);
    async function upgrade() {
      const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
      if (!active || (isPlaying() && connection?.saveData)) return;
      // Detached images don't reach the document's normal print retry handler.
      high = new Image();
      for (const src of [avif, fallback]) {
        if (!active) return;
        if (!src) continue;
        high.src = src;
        try {
          await high.decode();
          if (active) image.src = high.src;
          return;
        } catch { /* Try the base print, then keep the decoded preview. */ }
      }
    }
    // Keep the previous decoded image on screen during fast changes. Promote a
    // thumbnail to full size only after the selection settles.
    const image = new Image();
    image.alt = photo.title;
    image.decoding = "async";
    image.fetchPriority = "high";
    image.src = thumb(photo);
    void image.decode().then(() => {
      if (!active) return;
      const previous = frame.lastElementChild;
      if (previous && !reduced() && image.animate) {
        frame.replaceChildren(previous, image);
        fade = image.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: isPlaying() ? 720 : 350, easing: "ease-out",
        });
        fade.onfinish = () => previous.remove();
      } else frame.replaceChildren(image);
      // Count the preview transfer towards the dwell time on a slow network.
      const remaining = (isPlaying() ? 240 : 170) - (performance.now() - selectedAt);
      timer = window.setTimeout(upgrade, Math.max(0, remaining));
    }, () => {
      if (!active) return;
      image.src = fallback;
      frame.replaceChildren(image);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (!image.isConnected && !image.complete) image.removeAttribute("src");
      if (high && !high.complete) high.removeAttribute("src");
      fade?.cancel();
    };
  }, [photo]);
  return <button type="button" className="frame" ref={button} data-photo={photo.hash}
    aria-label={"放大查看 " + photo.title} onClick={open} />;
}

function Orbit({ at, clock: { first, last } }: { at: number; clock: Clock }) {
  // Decorative camera-time path. Actual solar events are in the panel below.
  const night = at >= dusk;
  const t = night ? (at - dusk) / Math.max(1, last - dusk) : (at - first) / (dusk - first);
  const x = 14 + 222 * t, y = 69 - 208 * t * (1 - t);
  return (
    <svg className={night ? "light-orbit night" : "light-orbit"} viewBox="0 0 250 86" aria-hidden="true">
      <path d="M14 69Q125 -35 236 69" fill="none" stroke="currentColor" strokeDasharray="1 4" strokeWidth="1.5" />
      <path d="M14 69H236" stroke="currentColor" strokeOpacity=".55" />
      <circle cx="14" cy="69" r="2" fill="currentColor" /><circle cx="236" cy="69" r="2" fill="currentColor" />
      <g className="light-object" fill="currentColor" style={{ transform: `translate(${x}px, ${y}px)` }}>
        <circle className="light-sun" r="8" />
        <path className="light-moon" d="M3 -9A9.5 9.5 0 1 0 9 5A10 10 0 0 1 3 -9" />
      </g>
    </svg>
  );
}

const arrow = (
  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 12H21M14 5L21 12L14 19" stroke="currentColor" strokeWidth="1.3" fill="none" />
  </svg>
);

function Dial({ clock, index, activeStop, dragging, position, drag, select }: {
  clock: Clock; index: number; activeStop: number; dragging: boolean; position: number;
  drag: (time: number) => void; select: (i: number) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const { frames, first, last, span, closestFrame } = clock;
  const focus = (hover ?? (position - first) / span) * 108;
  const snap = (time: number) => { if (dragging) select(closestFrame(time)); };
  return (
    <div className="dial">
      <div className="ticks" aria-hidden="true">
        {Array.from({ length: 109 }, (_, i) => {
          const d = Math.abs(i - focus);
          const lift = d < 7 ? (1 + Math.cos(Math.PI * d / 7)) / 2 : 0;
          return <i key={i} style={lift ? { transform: `scaleY(${1 + lift * 1.05})` } : undefined} />;
        })}
      </div>
      <div className="light-track">
        <span className="light-dot" aria-hidden="true" />
        <input type="range" aria-label="按拍摄时刻选择"
          aria-valuetext={frames[index].at.slice(11, 16) + " " + frames[index].title}
          min={first} max={last} step={1} value={position}
          onPointerDown={event => {
            setHover(null);
            drag(event.currentTarget.valueAsNumber);
          }}
          onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (dragging) drag(value);
            else select(closestFrame(value));
          }}
          onPointerMove={event => {
            if (event.buttons || reduced()) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            setHover((event.clientX - bounds.left) / bounds.width);
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={event => snap(event.currentTarget.valueAsNumber)}
          onPointerCancel={event => snap(event.currentTarget.valueAsNumber)}
          onBlur={event => snap(event.currentTarget.valueAsNumber)}
        />
      </div>
      <div className="times">
        {stops.map(([at, name]) => (
          <button key={at} type="button" data-time={at} aria-pressed={activeStop === at}
            onClick={() => select(closestFrame(at))}>{name}</button>
        ))}
      </div>
    </div>
  );
}

export default function LightClock({ dated, settings, onOpen, viewerOpen }: {
  dated: Frame[]; settings: LightClockSettings; onOpen: OpenFrame; viewerOpen: boolean;
}) {
  const clock = useMemo(() => clockModel(dated, settings.reel), [dated, settings.reel]);
  const { frames, byHash, minutes, first, span, closestFrame, reel, filters } = clock;
  const [shared] = useState(() => new URLSearchParams(location.search).get("photo"));
  const opening = useMemo(() => {
    const linked = shared && frames.find(photo => photo.hash.startsWith(shared) || photo.slug === shared);
    if (linked) return linked.hash;
    return settings.opening && byHash.has(settings.opening) ? settings.opening : frames[0].hash;
  }, [frames, byHash, shared, settings.opening]);
  // Live preview updates the opening frame until the visitor chooses a time.
  const [selection, setSelection] = useState<{ hash: string; previous: string }>();
  const index = byHash.get(selection?.hash ?? opening) ?? byHash.get(opening)!;
  const previous = selection ? byHash.get(selection.previous) ?? index : index;
  const [dragMinute, setDragMinute] = useState<number | null>(null);
  const show = useCallback((i: number) => {
    const { hash } = frames[(i + frames.length) % frames.length];
    setSelection(current => hash === current?.hash ? current : { hash, previous: current?.hash ?? opening });
  }, [frames, opening]);
  const { stage, pause, stop, playing, control } = useReel(show, reel);
  const select = useCallback((i: number) => {
    stop();
    setDragMinute(null);
    show(i);
  }, [show, stop]);

  // Keep the solar panel and adjacent thumbnails stable until the dial settles.
  const dragging = dragMinute !== null;
  const current = dragging ? closestFrame(dragMinute) : index;
  const photo = frames[current];
  const at = minutes[current];
  const time = photo.at.slice(11, 16);
  const prior = frames[previous].at.slice(11, 16);
  const start = Math.max(0, Math.min(frames.length - 8, index - 3));
  const [activeStop, , tint, shade] = stops.reduce((a, b) => Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a);
  const position = dragMinute ?? at;
  const style = {
    "--light-tint": tint, "--light-shade": shade,
    "--light-at": ((position - first) / span) * 100 + "%",
  } as CSSProperties;

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (viewerOpen || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    if (event.target !== document.body && !stage.current?.contains(event.target as Node)) return;
    const slider = event.target instanceof HTMLInputElement;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight" || (slider && ["ArrowUp", "ArrowDown"].includes(event.key))) {
      event.preventDefault();
      select(current + (event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1));
    } else if (event.key === "Escape") pause();
  });
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="light-clock" style={style}>
      <section className={dragging ? "clock light-stage scrubbing" : "clock light-stage"} ref={stage} aria-label={settings.name}>
        <div id="stage">
          <ClockFrame photo={photo} playing={playing} open={() => { pause(); show(current); onOpen(photo, frames); }} />
          <div className="id">
            <div className="light-label"><em lang="en">{settings.title}</em><span>{settings.name}</span></div>
            <h1 aria-label={time}>
              {Array.from(time, (digit, i) => {
                const changed = !dragging && digit !== prior[i];
                return <span key={time + i} data-prior={changed ? prior[i] : undefined}
                  className={changed ? (current < previous ? "light-back" : "light-forward") : undefined}>{digit}</span>;
              })}
            </h1>
          </div>
          <Orbit at={at} clock={clock} />
          <div className="legend">
            <button type="button" aria-label="上一帧" onClick={() => select(current - 1)}>{arrow}</button>
            <div>
              <strong>{photo.title}</strong>
              <small>{photo.at.slice(0, 10).replaceAll("-", ".")}　/　{pad(current + 1)} · {frames.length}</small>
            </div>
            <button type="button" aria-label="下一帧" onClick={() => select(current + 1)}>{arrow}</button>
          </div>
          {reel.length > 1 && control}
        </div>
        <Dial clock={clock} index={current} activeStop={activeStop} dragging={dragging} position={position} select={select}
          drag={value => { stop(); setDragMinute(value); }} />
      </section>
      <ScheduleVisiblePhotos value>
        <GalleryThumbnailsPaused value={viewerOpen}>
          {settings.showSolar && <SolarPanel filters={filters} index={index} select={select} />}
          {settings.showNear && <section className="light-near" aria-label="相邻时刻">
            <div className="heading">
              <h2 ref={revealDetailOnScroll}>相邻时刻</h2>
              <small>按拍摄时间排序　 /　 {frames.length} 帧</small>
            </div>
            <div id="near">
              {frames.slice(start, start + 8).map((item, offset) => (
                <button key={item.hash} ref={revealDetailOnScroll} type="button" data-i={start + offset} aria-pressed={start + offset === index}
                  style={{ "--enter-delay": `${offset * 22}ms` } as CSSProperties}
                  aria-label={item.title + " " + item.at.slice(11, 16)} onClick={() => select(start + offset)}>
                  <ClockThumbnail frame={item} />
                  {item.at.slice(11, 16)}
                </button>
              ))}
            </div>
          </section>}
        </GalleryThumbnailsPaused>
      </ScheduleVisiblePhotos>
      <a className="light-backlink" href="/exhibitions" lang="en">← Exhibitions</a>
    </div>
  );
}
