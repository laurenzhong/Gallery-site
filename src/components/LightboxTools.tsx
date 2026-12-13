import { CircleCheck, Ellipsis, Fullscreen, Heart, Info, Minimize, Pause, Play, Scan } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { Photo } from "../data/photos";
import type { PhotoMeta } from "../data/stories";
import { useMarks } from "./explore/useLocalChoices";
import { fieldHref } from "./fieldReader/fieldLinks";

type ToolsProps = {
  photo: Photo;
  meta?: PhotoMeta;
  index: number;
  total: number;
  dialog: RefObject<HTMLDialogElement | null>;
  immersive: boolean;
  setImmersive: (active: boolean) => void;
  allowPicks?: boolean;
  year?: string;
  onNavigate: (index: number) => void;
};

function caption(photo: Photo, meta?: PhotoMeta) {
  const date = (photo.capturedAt || meta?.date)?.slice(0, 16).replace("T", " ");
  const place = photo.place || meta?.location;
  const label = place && !/^-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?$/.test(place.trim()) ? place : "";
  return [date, label].filter(Boolean).join(" · ");
}

function Extras({ photo, meta, year, dialog }: Pick<ToolsProps, "photo" | "meta" | "year" | "dialog">) {
  const [palette, setPalette] = useState<readonly string[]>([]);
  const placeHref = fieldHref(photo);
  const [status, setStatus] = useState("Save postcard");
  useEffect(() => {
    let active = true;
    void import("./explore/archiveFrames").then(({ paletteFor }) => {
      if (active) setPalette(paletteFor(photo));
    });
    return () => { active = false; };
  }, [photo]);

  const save = async () => {
    setStatus("Preparing…");
    try {
      const image = dialog.current?.querySelector<HTMLImageElement>(".advanced-lightbox-photo div:not([hidden]) > img:not([hidden])");
      const { postcard } = await import("./lightboxPostcard");
      await postcard(photo, caption(photo, meta), image);
      setStatus("Save another copy");
    } catch {
      setStatus("Retry postcard");
    }
  };

  return (
    <div className="photo-tools-menu">
      {palette.length > 0 && <>
        <span>Explore by colour</span>
        <div className="photo-tools-colours">
          {palette.map((tone, i) => (
            <a key={i} title={tone} aria-label={`Explore ${tone}`} style={{ background: tone }}
              href={"/archive?" + new URLSearchParams({ view: "colour", tone, ...(year ? { year } : {}) })} />
          ))}
        </div>
      </>}
      {placeHref && <a className="photo-tools-place" href={placeHref}>在地图查看 ↗</a>}
      <button type="button" disabled={status === "Preparing…"} onClick={save}>{status}</button>
    </div>
  );
}

function useIdleControls(dialog: ToolsProps["dialog"], enabled: boolean) {
  useEffect(() => {
    const element = dialog.current;
    if (!element || !enabled) return;
    let timer: number;
    function show() {
      element!.removeAttribute("data-idle");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => element!.setAttribute("data-idle", ""), 2800);
    }
    const events = ["pointermove", "pointerdown", "keydown", "focusin"];
    events.forEach(name => element.addEventListener(name, show));
    show();
    return () => {
      window.clearTimeout(timer);
      element.removeAttribute("data-idle");
      events.forEach(name => element.removeEventListener(name, show));
    };
  }, [dialog, enabled]);
}

export default function LightboxTools({ photo, meta, index, total, dialog, immersive, setImmersive, allowPicks, year, onNavigate }: ToolsProps) {
  const saved = useMarks("qt.saved");
  const picks = useMarks("qt.picks");
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(5);
  const [more, setMore] = useState(false);
  const extras = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [error, setError] = useState(false);
  const ownFullscreen = useRef(false);
  const hash = photo.hash;
  const marked = !!hash && saved.marks.has(hash);
  const picked = !!hash && picks.marks.has(hash);
  const mode = immersive ? "Details" : "Focus";

  useIdleControls(dialog, immersive && !more);
  const advance = useEffectEvent(() => onNavigate((index + 1) % total));
  useEffect(() => {
    if (!playing || !immersive || total < 2) return;
    const timer = window.setTimeout(advance, seconds * 1000);
    const pause = () => setPlaying(false);
    document.addEventListener("visibilitychange", pause);
    const element = dialog.current;
    element?.addEventListener("play", pause, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", pause);
      element?.removeEventListener("play", pause, true);
    };
  }, [dialog, immersive, index, playing, seconds, total]);

  useEffect(() => {
    if (!more) return;
    const outside = (event: Event) => {
      if (!extras.current?.contains(event.target as Node)) setMore(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMore(false);
      menuButton.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [more]);

  useEffect(() => {
    const sync = () => {
      if (!document.fullscreenElement) ownFullscreen.current = false;
      setFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (ownFullscreen.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        ownFullscreen.current = true;
      }
    } catch {
      setError(true);
    }
  };

  return (
    <>
      <div className="photo-tools" role="group" aria-label="Photo controls">
        <button className="photo-tools-mode" type="button" title={mode} aria-label={mode} onClick={() => {
          setPlaying(false);
          setImmersive(!immersive);
          if (dialog.current) dialog.current.scrollTop = 0;
        }}>
          {immersive ? <Info /> : <Scan />}<span>{mode}</span>
        </button>
        {hash && <button type="button" data-save={hash} title="Save to favourites" aria-label="Save to favourites"
          aria-pressed={marked} onClick={() => saved.toggle(hash)}><Heart fill={marked ? "currentColor" : "none"} /></button>}
        {allowPicks && hash && <button type="button" data-pick={hash} title="Mark as a pick" aria-label="Mark as a pick"
          aria-pressed={picked} onClick={() => picks.toggle(hash)}><CircleCheck /></button>}
        <div ref={extras}>
          <button ref={menuButton} type="button" title="More" aria-label="More" aria-expanded={more}
            onClick={() => { setMore(!more); setPlaying(false); }}><Ellipsis /></button>
          {more && <Extras key={photo.id} photo={photo} meta={meta} year={year} dialog={dialog} />}
        </div>
        {(saved.temporary || picks.temporary) && <span className="photo-tools-status" role="status">Saved for this visit only</span>}
      </div>
      {immersive && (
        <div className="photo-caption">
          <div role="status">
            <small>{index + 1} / {total}　{caption(photo, meta)}</small>
            <strong>{photo.title}</strong>
          </div>
          {total > 1 && <>
            <button type="button" title={playing ? "Pause slideshow" : "Play slideshow"}
              aria-label={playing ? "Pause slideshow" : "Play slideshow"} onClick={() => setPlaying(!playing)}>
              {playing ? <Pause /> : <Play />}
            </button>
            <select aria-label="Slide interval" value={seconds} onChange={event => setSeconds(Number(event.target.value))}>
              {[3, 5, 10].map(n => <option key={n} value={n}>{n}s</option>)}
            </select>
          </>}
          {document.fullscreenEnabled && <button type="button" title={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize /> : <Fullscreen />}
          </button>}
          {error && <span className="photo-tools-status" role="alert">Fullscreen unavailable</span>}
        </div>
      )}
    </>
  );
}
