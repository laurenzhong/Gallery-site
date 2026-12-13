import { useEffect, useRef, useState } from "react";

type Ambience = "surf" | "wind";
type Track = {
  context: AudioContext;
  master: GainNode;
  player?: HTMLAudioElement;
  url?: string;
  timer?: number;
};

function fade({ context, master }: Track, level: number, seconds: number) {
  const gain = master.gain;
  const now = context.currentTime;
  if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
  else {
    const current = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(current, now);
  }
  gain.linearRampToValueAtTime(level, now + seconds);
}

function release(track: Track) {
  window.clearTimeout(track.timer);
  if (track.player) {
    track.player.pause();
    track.player.removeAttribute("src");
    track.player.load();
  }
  if (track.url) URL.revokeObjectURL(track.url);
  void track.context.close().catch(() => {});
}

function synthesize({ context, master }: Track, kind: Ambience) {
  const wind = kind === "wind";
  const buffer = context.createBuffer(1, context.sampleRate * 9, context.sampleRate);
  const noise = buffer.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const pulse = context.createGain();
  source.buffer = buffer;
  source.loop = true;
  filter.type = wind ? "bandpass" : "lowpass";
  filter.frequency.value = wind ? 460 : 1200;
  filter.Q.value = wind ? 0.58 : 0.3;
  pulse.gain.value = 0.36;
  for (const [hz, depth] of wind ? [[0.08, 0.18], [0.19, 0.06]] : [[0.135, 0.22], [0.061, 0.08]]) {
    const wave = context.createOscillator();
    const amount = context.createGain();
    wave.frequency.value = hz;
    amount.gain.value = depth;
    wave.connect(amount).connect(pulse.gain);
    wave.start();
  }
  source.connect(filter).connect(pulse).connect(master);
  source.start();
}

export function useExhibitionSound(initial: Ambience) {
  const [playing, setPlaying] = useState(false);
  const [source, setSource] = useState<Ambience | "recording">(initial);
  const [recording, setRecording] = useState<File>();
  const [status, setStatus] = useState("");
  const settings = useRef<HTMLDetailsElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const level = useRef(0.25);
  const active = useRef<Track | null>(null);
  const fading = useRef<Track | null>(null);

  useEffect(() => {
    const dispose = () => {
      if (active.current) release(active.current);
      if (fading.current) release(fading.current);
      active.current = fading.current = null;
    };
    const silence = () => {
      dispose();
      setPlaying(false);
    };
    const visibility = () => { if (document.hidden) silence(); };
    const dismiss = (event: MouseEvent) => {
      if (settings.current?.open && !settings.current.contains(event.target as Node)) settings.current.open = false;
    };
    document.addEventListener("click", dismiss);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", silence);
    return () => {
      document.removeEventListener("click", dismiss);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", silence);
      dispose();
    };
  }, []);

  function stop() {
    const track = active.current;
    if (!track) return;
    active.current = null;
    setPlaying(false);
    if (track.context.state !== "running") return release(track);
    if (fading.current) release(fading.current);
    fading.current = track;
    fade(track, 0, 0.45);
    track.timer = window.setTimeout(() => {
      release(track);
      fading.current = null;
    }, 520);
  }

  // Create audio only during a user gesture. A file may finish loading after
  // a source change or navigation, so only the current track can update the UI.
  async function start(kind: typeof source) {
    setStatus("");
    let track: Track | undefined;
    try {
      const context = new AudioContext();
      const master = context.createGain();
      track = active.current = { context, master };
      master.gain.value = 0;
      master.connect(context.destination);
      setPlaying(true);
      if (kind === "recording" && recording) {
        track.url = URL.createObjectURL(recording);
        track.player = new Audio(track.url);
        track.player.loop = true;
        context.createMediaElementSource(track.player).connect(master);
        await Promise.all([context.resume(), track.player.play()]);
      } else {
        synthesize(track, kind === "wind" ? "wind" : "surf");
        await context.resume();
      }
      if (active.current === track) fade(track, level.current, 1.5);
    } catch {
      if (track && track !== active.current) return;
      active.current = null;
      if (track) release(track);
      setPlaying(false);
      setStatus("无法播放，请尝试其他音频。");
    }
  }

  function toggle() {
    if (active.current) stop();
    else void start(source);
  }
  function closeSettings() {
    if (!settings.current) return;
    settings.current.open = false;
    settings.current.querySelector("summary")?.focus({ preventScroll: true });
  }

  const label = playing ? "关闭环境音" : "开启环境音";
  const icon = <i aria-hidden="true"><b /><b /><b /><b /></i>;
  const controls = (
    <div className="ambient">
      <button type="button" className="qt-audio" aria-pressed={playing} onClick={toggle}>{icon}<span>{label}</span></button>
      <details ref={settings} onKeyDown={event => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.stopPropagation();
          closeSettings();
        }
      }}>
        <summary>声音设置</summary>
        <div className="qt-mixer">
          <select aria-label="环境音来源" value={source} onChange={event => {
            const next = event.currentTarget.value as typeof source;
            setSource(next);
            setStatus("");
            if (active.current) {
              stop();
              void start(next);
            }
          }}>
            <option value="surf">海浪 · 合成</option>
            <option value="wind">风声 · 合成</option>
            {recording && <option value="recording">本机录音</option>}
          </select>
          <label>音量<input type="range" min={0} max={70} defaultValue={25} aria-label="环境音音量" onChange={event => {
            level.current = event.currentTarget.valueAsNumber / 100;
            if (active.current) fade(active.current, level.current, 0.13);
          }} /></label>
          <button type="button" onClick={() => fileInput.current?.click()}>导入本机录音</button>
          <input ref={fileInput} type="file" hidden accept="audio/*" onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            event.currentTarget.value = "";
            stop();
            setRecording(file);
            setSource("recording");
            setStatus("录音已就绪，点击开启环境音。");
            closeSettings();
          }} />
          <small>录音仅在本机播放，切换展览后清除。</small>
        </div>
      </details>
      <small role="status">{status}</small>
    </div>
  );
  const mini = (
    <button type="button" className="qt-audio qt-mini" aria-pressed={playing} aria-label={label} title={label} onClick={toggle}>
      {icon}
    </button>
  );
  return { controls, mini };
}
