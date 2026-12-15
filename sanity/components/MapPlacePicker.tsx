import { useEffect, useMemo, useRef, useState } from "react";
import type { SanityClient } from "sanity";
import { searchLimit } from "../../src/lib/mapSearchIntent.mjs";
import { rankMapPhotos, type PhotoPlace, type SearchPhoto } from "./mapPhotoSearch";
import { searchMapPlaces, type PlaceResult } from "./mapPlaceSearch";
import { parseMapSearch, type MapSearchIntent } from "./mapSearchRequest";

type Props = {
  client: SanityClient;
  nearby: PlaceResult[];
  photos: readonly SearchPhoto[];
  selected?: SearchPhoto;
  morePhotos: boolean;
  disabled: boolean;
  select: (place: PlaceResult) => void;
};

type SearchMode = "place" | "description";
type Clues = Awaited<ReturnType<typeof parseMapSearch>>;
const normalize = (text: string) => text.toLowerCase().replace(/[\s·,，、]/g, "");

// The suggestion changes the submit button, never dispatches a request while typing.
function suggestedMode(input: string): SearchMode {
  return /上次|最近|那次|那天|那张|那段|那条|拍到|拍过|拍的|拍摄|我在|我的|旅行时|的地方|的照片|找一|有.{1,10}的|(?:19|20)\d{2}(?:年|[-/])|\b(?:last time|last trip|where I|with a|photo of|I took)\b/i.test(input) ||
    (input.match(/\p{Script=Han}/gu)?.length ?? 0) >= 12 ? "description" : "place";
}

function photoResults(photos: readonly SearchPhoto[], selected: SearchPhoto | undefined, clues: Clues, places: PlaceResult[]) {
  const times = new Map(clues.captureTimes?.map(row => [row.assetId, row.capturedAt]));
  const timed = (photo: SearchPhoto) => {
    const time = photo.assetId && times.get(photo.assetId);
    return !photo.assetDate && !photo.capturedLocal && time ? { ...photo, assetDate: time } : photo;
  };
  return rankMapPhotos(photos.map(timed), clues, selected && timed(selected), places);
}

function searchTerms(clues: MapSearchIntent) {
  return [clues.place, clues.date, clues.recent ? "最近一次" : "", ...clues.keywords].filter(Boolean);
}

function namedPlace(text: string): MapSearchIntent {
  return { place: text.trim(), aliases: [], keywords: [], date: "", recent: false };
}

function PlaceRows({ items, disabled, pick }: {
  items: (PlaceResult | PhotoPlace)[]; disabled: boolean; pick: (place: PlaceResult) => void;
}) {
  return items.map(place => {
    const link = "url" in place && place.url;
    const image = "imageUrl" in place && place.imageUrl;
    return <div className="gm-place" key={place.title + place.point.join("/")}>
      <button type="button" disabled={disabled} onClick={() => pick(place)}>
        {image && <img alt="" width={60} height={44} loading="lazy" src={image + "?w=160&h=120&fit=crop&auto=format"}
          onError={event => { event.currentTarget.hidden = true; }} />}
        <span><strong>{place.title}</strong>{place.detail && <small>{place.detail}</small>}</span>
      </button>
      {link && <a href={link} target="_blank" rel="noreferrer" aria-label={"查看" + place.title + "的来源"}>来源</a>}
    </div>;
  });
}

export function MapPlacePicker({ client, nearby, photos, morePhotos, selected, disabled, select }: Props) {
  const pending = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [preferred, setPreferred] = useState<SearchMode>();
  const mode = preferred ?? suggestedMode(input);
  const description = mode === "description";
  const [online, setOnline] = useState<PlaceResult[]>();
  const [clues, setClues] = useState<Clues>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const term = normalize(input);
  const local = useMemo(() => term && !description
    ? nearby.filter(item => normalize(item.title).includes(term)).slice(0, 4) : [], [term, description, nearby]);
  const references = useMemo(() => {
    if (!clues && (description || term.length < 2)) return [];
    const matched = photoResults(photos, selected, clues ?? namedPlace(input), online ?? []);
    return matched.filter(item => !local.some(place =>
      place.point[0] === item.point[0] && place.point[1] === item.point[1])).slice(0, 4);
  }, [clues, photos, selected, online, local, term, description, input]);

  useEffect(() => () => pending.current?.abort(), []);
  function stop() {
    pending.current?.abort();
    pending.current = null;
    setProgress("");
  }
  function reset() {
    stop();
    setOnline(undefined);
    setClues(undefined);
    setError("");
  }
  function changeMode(next: SearchMode) {
    if (next !== mode) {
      if (next === "place" && clues?.place) setInput(clues.place);
      reset();
    }
    setPreferred(next);
    setOpen(true);
    field.current?.focus();
  }
  async function submit() {
    const text = input.trim();
    if (!text || pending.current || disabled) return;
    // Reopening the same results or retrying a failed map provider must not
    // spend another model call. Editing the text or mode clears the clues.
    if (online && !error && (online.length || references.length)) {
      setOpen(true);
      return;
    }
    setError("");
    setOnline(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setOpen(true);
    try {
      setProgress(description ? "AI 正在提取地名、时间和画面线索…" : "正在搜索地图…");
      const intent: Clues = clues ?? (description ? await parseMapSearch(client, text, signal) : namedPlace(text));
      if (signal.aborted) return;
      setClues(intent);
      if (!intent.place) {
        setOnline([]);
        return;
      }
      // A description search sends just the validated place name to maps.
      setProgress("正在查询地图上的「" + intent.place + "」…");
      const results = await searchMapPlaces(intent.place, signal);
      if (!signal.aborted) setOnline(results);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error && reason.name === "Error" ? reason.message
        : "搜索暂时不可用，请重试或在地图上选点。");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setProgress("");
      }
    }
  }
  function close() {
    stop();
    setOpen(false);
  }
  function pick(place: PlaceResult) {
    close();
    select(place);
  }
  const results = local.length + references.length + (online?.length ?? 0);
  const terms = description && clues ? searchTerms(clues) : [];
  const hasMap = online?.some(place => place.provider === "osm");
  const hasWiki = online?.some(place => place.provider === "wiki");
  return <div className="gm-search" role="search" aria-label="查找拍摄地点"
    onKeyDown={event => { if (event.key === "Escape") close(); }}>
    <div className="gm-between">
      <div className="gm-search-modes" role="group" aria-label="地点搜索方式">
        <button type="button" aria-pressed={!description} disabled={disabled} onClick={() => changeMode("place")}>搜地名</button>
        <button type="button" aria-pressed={description} disabled={disabled} onClick={() => changeMode("description")}>AI 描述找地点</button>
      </div>
      {!open && results > 0 && <button type="button" className="gm-link" disabled={disabled} onClick={() => setOpen(true)}>
        查看候选地点 ({results})</button>}
    </div>
    <div className="gm-inline">
      <input ref={field} type="search" placeholder={description ? "如上次在西贡海边有石阶的地方" : "地名或地标，如京都清水寺"}
        value={input} maxLength={searchLimit} disabled={disabled} aria-label={description ? "描述拍摄地点" : "搜索地名或地标"}
        autoComplete="off" onFocus={() => setOpen(true)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) void submit();
        }}
        onChange={event => {
          const value = event.currentTarget.value;
          reset();
          setInput(value);
          if (!value) setPreferred(undefined);
          setOpen(true);
        }} />
      {progress ? <button type="button" onClick={close}>停止</button> :
        <button type="button" className="gm-primary" disabled={!input.trim() || disabled} onClick={() => void submit()}>
          {description ? "AI 查找" : "搜地图"}</button>}
    </div>
    <small>{description
      ? "仅将描述发给 AI，可能产生费用。提取的地名会发给 Photon，必要时查维基百科。照片和行程在图库内比对。"
      : "输入时先查图库。搜地图会将地名发送给 Photon，无结果时再查维基百科。"}</small>
    {open && (!!results || online || error || progress) && <div className="gm-results">
      <div className="gm-between">
        <strong>{progress ? "查找地点" : results ? "选择候选地点，在地图上核对" : "地点搜索"}</strong>
        <button type="button" className="gm-link" onClick={close}>收起</button>
      </div>
      {terms.length > 0 && <div className="gm-clues" aria-label="识别到的检索条件">
        {terms.map((word, i) => <span key={i}>{word}</span>)}
      </div>}
      {progress && <small role="status">{progress}</small>}
      {error && <small role="alert">{error}</small>}
      {results > 0 && <div className="gm-candidates">
        {(local.length > 0 || references.length > 0) && <>
          <h3>图库与行程</h3>
          <PlaceRows items={[...local, ...references]} pick={pick} disabled={disabled} />
        </>}
        {hasMap && <h3>地图地点</h3>}
        {hasWiki && <h3>维基百科地点</h3>}
        {online && <PlaceRows items={online} pick={pick} disabled={disabled} />}
      </div>}
      {online && !results && <p role="status">{description
        ? "没有找到可靠的拍摄点。试试补充城市、年份或画面中的地标。"
        : "没有匹配的地点。试试加入城市名，或用 AI 描述拍摄场景。"}</p>}
      {morePhotos && <small>只比对了已加载的照片。可在照片列表底部加载更多。</small>}
      {hasMap && <small>地图数据来自 <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon by komoot</a>
        {" · "}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></small>}
      {hasWiki && <small>地名来自维基百科（<a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA</a>）</small>}
    </div>}
  </div>;
}
