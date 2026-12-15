import { useEffect, useRef, useState } from "react";
import { searchPlaces, type PlaceResult } from "./mapPlaceSearch";

type Props = {
  nearby: PlaceResult[];
  disabled: boolean;
  select: (place: PlaceResult) => void;
};

const normalize = (text: string) => text.toLowerCase().replace(/[\s·,，、]/g, "");

export function MapPlacePicker({ nearby, disabled, select }: Props) {
  const pending = useRef<AbortController | null>(null);
  const [input, setInput] = useState("");
  const [online, setOnline] = useState<PlaceResult[]>();
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const term = normalize(input);
  const local = term ? nearby.filter(item => normalize(item.title).includes(term)).slice(0, 4) : [];
  useEffect(() => () => pending.current?.abort(), []);

  const reset = () => {
    pending.current?.abort();
    setSearching(false);
    setOnline(undefined);
    setError("");
  };
  async function submit() {
    if (!input.trim() || searching || disabled) return;
    reset();
    const controller = new AbortController();
    pending.current = controller;
    setSearching(true);
    setOpen(true);
    try {
      const results = await searchPlaces(input, controller.signal);
      if (!controller.signal.aborted) setOnline(results);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error && reason.name === "Error"
        ? reason.message : "地名搜索暂时不可用，请稍后重试或直接点地图。");
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  const results = (places: PlaceResult[]) => places.map((place, index) => (
    <div className="gm-place" key={index}>
      <button type="button" disabled={disabled} onClick={() => {
        reset();
        setOpen(false);
        setInput("");
        select(place);
      }}>
        <strong>{place.title}</strong>
        {place.detail && <span>{place.detail}</span>}
      </button>
      {place.url && <a href={place.url} target="_blank" rel="noreferrer" aria-label={place.title + "的维基百科词条"}>来源</a>}
    </div>
  ));

  return <div className="gm-search" role="search" aria-label="查找拍摄地点"
    onKeyDown={event => { if (event.key === "Escape") { reset(); setOpen(false); } }}>
    <div className="gm-inline">
      <input type="search" placeholder="搜索地名或地标，如京都清水寺" value={input} maxLength={100}
        disabled={disabled} aria-label="搜索地名或地标" autoComplete="off"
        onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
        }}
        onChange={event => { reset(); setInput(event.currentTarget.value); setOpen(true); }} />
      <button type="button" className="gm-primary" disabled={!input.trim() || disabled || searching}
        onClick={() => void submit()}>{searching ? "搜索中…" : "联网搜索"}</button>
    </div>
    <small>优先匹配图库地点。联网搜索会将输入的地名发送给维基百科。</small>
    {open && (local.length > 0 || online || error || searching) && <div className="gm-results">
      <div className="gm-between">
        <strong>{local.length ? "图库地点" : "维基百科"}</strong>
        <button type="button" className="gm-link" onClick={() => { reset(); setOpen(false); }}>收起</button>
      </div>
      {results(local)}
      {local.length > 0 && online && <strong>维基百科</strong>}
      {online && results(online)}
      {online && !online.length && <p role="status">没有找到带坐标的地点。试试附近的地标，或在地图上选点。</p>}
      {error && <p role="alert">{error}</p>}
      {!!online?.length && <small>地名来自维基百科（<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA</a>），选中后请核对地图。</small>}
    </div>}
  </div>;
}
