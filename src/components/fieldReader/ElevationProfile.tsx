import { useId, useRef, type CSSProperties, type PointerEvent } from "react";
import { alongTrack, clamp, distanceM, elevationM, km, numberLabel, stopDistances, total, type TrackSample } from "./track";

const peak = Math.max(...elevationM);
const profile = distanceM.map((m, i) =>
  `${(m / total * 1000).toFixed(2)},${(94 - elevationM[i] / peak * 88).toFixed(2)}`,
).join(" ");
const steps: Record<string, number> = {
  ArrowRight: 100, ArrowLeft: -100, ArrowUp: 100, ArrowDown: -100, PageUp: 1000, PageDown: -1000,
};

type ProfileProps = {
  distance: number;
  sample: TrackSample;
  previewing: boolean;
  onPreview: (distance: number | null) => void;
  onSeek: (distance: number, commit?: boolean) => void;
};

function pointerDistance(event: PointerEvent<HTMLInputElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  return total * clamp((event.clientX - rect.left) / rect.width);
}

export function ElevationProfile({ distance, sample, previewing, onPreview, onSeek }: ProfileProps) {
  const clipId = useId();
  const drag = useRef<{ id: number; x: number; y: number; started: boolean } | null>(null);
  // Hover previews the profile without changing the slider's committed value.
  const selected = previewing ? alongTrack(distance) : sample;
  const css = {
    "--progress": sample.progress * 100 + "%",
    "--level": 94 - sample.height / peak * 88 + "%",
  } as CSSProperties;
  return <div className={`fn-profile${previewing ? " fn-previewing" : ""}`} style={css}>
    <div className="fn-data" aria-live="off">
      <span><output className="fn-distance">{km(sample.metres)}</output> km</span>
      <span>海拔 <output className="fn-altitude">{sample.height}</output> m</span>
      <output className="fn-progress">{Math.round(sample.progress * 100)}%</output>
    </div>
    <div className="fn-graph">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><clipPath id={clipId}><rect width={sample.progress * 1000} height="100" /></clipPath></defs>
        <polygon points={`0,100 ${profile} 1000,100`} fill="#ced7cf" />
        <polygon points={`0,100 ${profile} 1000,100`} fill="#547361" clipPath={`url(#${clipId})`} />
        <polyline points={profile} fill="none" stroke="#425f50" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="fn-ticks" aria-hidden="true">
        {stopDistances.map((metres, i) => <i key={metres} style={{ left: metres / total * 100 + "%" }}>{numberLabel(i)}</i>)}
      </div>
      <div className="fn-cursor" />
      <input className="fn-scrub" type="range" min={0} max={total} step="any" value={distance}
        aria-label="沿海拔曲线定位" aria-valuetext={`${km(distance)} 公里，海拔 ${selected.height} 米`}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.preventDefault();
          const started = event.pointerType !== "touch";
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, started };
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          if (started) onSeek(pointerDistance(event), false);
        }}
        onPointerMove={event => {
          const origin = drag.current;
          if (origin?.id !== event.pointerId) {
            if (event.pointerType === "mouse" && !event.buttons) onPreview(pointerDistance(event));
            return;
          }
          if (!origin.started) {
            const x = Math.abs(event.clientX - origin.x), y = Math.abs(event.clientY - origin.y);
            if (Math.max(x, y) < 8) return;
            if (y >= x) { drag.current = null; return; }
            origin.started = true;
          }
          onSeek(pointerDistance(event), false);
        }}
        onPointerUp={event => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          onSeek(pointerDistance(event));
        }}
        onPointerLeave={() => onPreview(null)}
        onLostPointerCapture={event => {
          if (drag.current?.id !== event.pointerId) return;
          if (drag.current.started) onSeek(distance);
          drag.current = null;
        }}
        onChange={event => {
          if (drag.current === null) onSeek(event.currentTarget.valueAsNumber);
        }}
        onKeyDown={event => {
          if (event.key === "Home" || event.key === "End" || Object.hasOwn(steps, event.key)) {
            event.preventDefault();
            onSeek(event.key === "Home" ? 0 : event.key === "End" ? total : clamp(distance + steps[event.key], 0, total));
          }
        }} />
    </div>
    <small>海拔剖面 · 点按定位<span>全程 {km(total)} km</span></small>
  </div>;
}
