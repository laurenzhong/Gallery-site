import { useEffect, useRef, useState } from "react";
import type { LiveCover } from "./liveVideo";

type Props = {
  muted: boolean;
  video: File;
  time: number;
  duration: number;
  disabled: boolean;
  onChange: (cover: LiveCover) => void;
  onBusy: (busy: boolean) => void;
};

export function LiveCoverPicker({ video, time, duration, disabled, onChange, onBusy, muted }: Props) {
  const details = useRef<HTMLDetailsElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const activeJob = useRef<AbortController | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState(time);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const preview = expanded || saving;
  useEffect(() => () => activeJob.current?.abort(), []);

  useEffect(() => {
    const element = player.current;
    if (!preview || !element) return;
    setPosition(time);
    setError("");
    setReady(false);
    setUnavailable(false);
    setPlaying(false);
    const url = URL.createObjectURL(video);
    element.src = url;
    element.load();
    return () => {
      element.pause();
      element.removeAttribute("src");
      element.load();
      URL.revokeObjectURL(url);
    };
  }, [preview, video, time]);

  function seek(value: number) {
    const element = player.current;
    if (!element) return;
    element.pause();
    if (element.readyState >= 1) element.currentTime = value;
    setPosition(value);
  }

  function togglePlayback() {
    const element = player.current;
    if (!element) return;
    if (!element.paused) { element.pause(); return; }
    setError("");
    element.currentTime = 0;
    void element.play().catch(() => {
      if (player.current === element && !element.seeking) setError("预览播放失败，仍可拖动滑杆选择封面。");
    });
  }

  async function apply() {
    const element = player.current;
    if (!element || saving || disabled) return;
    element.pause();
    const controller = new AbortController();
    activeJob.current = controller;
    setSaving(true);
    onBusy(true);
    setError("");
    try {
      const { changeLiveCover } = await import("./liveVideo");
      const cover = await changeLiveCover(video, ready ? element.currentTime : position, duration, controller.signal);
      if (details.current) {
        details.current.open = false;
        setExpanded(false);
        onChange(cover);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "生成封面失败，请重试。");
    } finally {
      activeJob.current = null;
      setSaving(false);
      onBusy(false);
    }
  }

  const locked = disabled || saving;
  const buttonStyle = { minHeight: 44, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 6, fontSize: 13, padding: "0 6px" };
  return <details ref={details} name="gallery-live-cover" style={{ minWidth: 0, alignSelf: "start" }}
    onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary aria-disabled={disabled || saving} onClick={(event) => {
      if (disabled || saving) event.preventDefault();
    }} style={{ padding: "12px 0", color: disabled ? "var(--gi-muted, #64748b)" : "var(--gi-link, #1d4ed8)", fontSize: 13, cursor: "pointer" }}>
      预览和选封面 · {duration.toFixed(1)} 秒
    </summary>
    {preview && <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
      <video ref={player} playsInline muted={muted} preload="auto" aria-label="实况预览" hidden={unavailable}
        style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "contain", background: "var(--gi-surface, #eef2f5)", borderRadius: 5 }}
        onLoadedMetadata={() => seek(time)} onLoadedData={() => setReady(true)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => {
          if (!event.currentTarget.seeking) setPosition(event.currentTarget.currentTime);
        }}
        onError={() => { setUnavailable(true); setReady(false); }} />
      {unavailable && <span style={{ fontSize: 13 }}>当前浏览器无法播放本地预览，仍可选取时间并应用封面。</span>}
      <label style={{ display: "grid", fontSize: 13, color: "var(--gi-muted, #475569)", minWidth: 0 }}>
        封面位置 · {position.toFixed(2)} 秒
        <input type="range" aria-label="封面位置" aria-valuetext={position.toFixed(2) + " 秒"}
          min={0} max={Math.max(0, duration - 0.05)} step={0.01} value={position} disabled={locked}
          style={{ minWidth: 0, width: "100%", margin: 0, height: 40, accentColor: "var(--gi-link, #1d4ed8)" }}
          onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
      </label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button type="button" style={{ ...buttonStyle, background: "var(--gi-paper, #fff)", color: "var(--gi-text, #334155)" }}
          onClick={togglePlayback} disabled={locked || !ready}>{playing ? "暂停" : "从头播放"}</button>
        <button type="button" style={{ ...buttonStyle, background: locked ? "var(--gi-line, #cbd5e1)" : "#1d4ed8", color: "#fff" }}
          onClick={() => void apply()} disabled={locked}>{saving ? "生成中…" : "应用封面"}</button>
      </div>
      {error && <span role="alert" style={{ fontSize: 12, color: "var(--gi-error, #a5281b)" }}>{error}</span>}
    </div>}
  </details>;
}
