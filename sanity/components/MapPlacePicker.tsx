import { useEffect, useMemo, useRef, useState } from "react";
import type { SanityClient } from "sanity";
import { searchLimit } from "../../src/lib/mapSearchIntent.mjs";
import { rankMapPhotos, type PhotoPlace, type SearchPhoto } from "./mapPhotoSearch";
import { searchMapPlaces, type PlaceResult } from "./mapPlaceSearch";
import { parseMapSearch, type MapSearchIntent } from "./mapSearchRequest";

import { findShootingPoints, searchable, type Analysis, type SelectionPhoto, type ShootingResults } from "./mapShootingSearch";

type Props = {
  client: SanityClient;
  nearby: PlaceResult[];
  photos: readonly SearchPhoto[];
  selectedPhotos?: readonly SelectionPhoto[];
  onQuery?: (value: string) => void;
  inspect?: (landmark?: PlaceResult, viewpoint?: PlaceResult) => void;
  selectShots?: (place: PlaceResult, ids: string[]) => void;
  morePhotos: boolean;
  disabled: boolean;
  select: (place: PlaceResult) => void;
};

type Clues = Awaited<ReturnType<typeof parseMapSearch>>;
const normalize = (text: string) => text.toLowerCase().replace(/[\s·,，、]/g, "");

// The suggestion changes the submit button, never dispatches a request while typing.
function isDescription(input: string) {
  return /上次|最近|那次|那天|那张|那段|那条|拍到|拍过|拍的|拍摄|我在|我的|旅行时|的地方|的照片|找一|有.{1,10}的|(?:19|20)\d{2}(?:年|[-/])|\b(?:last time|last trip|where I|with a|photo of|I took)\b/i.test(input) ||
    (input.match(/\p{Script=Han}/gu)?.length ?? 0) >= 12;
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

function ShotResults({ result, disabled, choose, inspect }: {
  result: ShootingResults; disabled: boolean;
  choose: (place: PlaceResult, ids: string[]) => void;
  inspect: Props["inspect"];
}) {
  const labels = { likely: "符合", uncertain: "待核对", unlikely: "不太符合" };
  const indices = new Map(result.shots.map(({ photo }, i) => [photo._id, i + 1]));
  return <>
    <div className="gm-shots">
      {result.shots.map(({ photo, shot }, i) => <div key={photo._id} className="gm-shot">
        {photo.imageUrl && <img width={52} height={42} alt="" loading="lazy"
          src={photo.imageUrl + "?w=144&h=112&fit=crop&auto=format"} />}
        <span><strong>{i + 1} · {photo.title || photo.sourceFilename || "未命名照片"}</strong>
          <small>{labels[shot.match]}{shot.clue && " · " + shot.clue}</small></span>
      </div>)}
    </div>
    {result.options.length > 0 && <h3>可能的拍摄点 · 点击预览，保存前可微调</h3>}
    {result.options.map(({ place, ids, reason }) => {
      const scope = ids.length === result.shots.length ? ids.length + " 张" :
        "第 " + ids.map(id => indices.get(id)).join("、") + " 张";
      const item = { ...place, detail: [scope, reason, place.detail].filter(Boolean).join(" · ") };
      return <PlaceRows key={place.point.join("/") + reason} items={[item]} disabled={disabled}
        pick={() => choose(place, ids)} />;
    })}
    {!result.options.length && !result.problem && <p role="status">
      没有足够线索确定拍摄点。可查看地标周边，在地图上手动选点。
    </p>}
    {result.landmarks.length > 0 && <div className="gm-landmarks">
      <small>地标仅供对照</small>
      {result.landmarks.slice(0, 3).map(place =>
        <button key={place.point.join("/")} type="button" className="gm-link" disabled={disabled}
          onClick={() => inspect?.(place)}>查看{place.title}</button>)}
    </div>}
  </>;
}

export function MapPlacePicker(props: Props) {
  // Preserve the query, but never carry visual results between selections.
  const [input, setInput] = useState("");
  const key = JSON.stringify(props.selectedPhotos?.map(p =>
    [p._id, p.assetId, p.aiEnabled, p.isHidden, p.geo?.visibility, p.date, p.capturedLocal]));
  return <SearchBox key={key} {...props} input={input} setInput={value => {
    setInput(value);
    props.onQuery?.(value);
  }} />;
}

function SearchBox({ client, nearby, photos, morePhotos, selectedPhotos = [], disabled, select, selectShots,
  inspect, input, setInput }: Props & { input: string; setInput: (value: string) => void }) {
  const pending = useRef<AbortController | null>(null);
  const batches = useRef(new Map<number, Analysis>());
  const eligible = searchable(selectedPhotos);
  const vision = eligible.length > 0;
  const skipped = selectedPhotos.length - eligible.length;
  const description = !vision && isDescription(input);
  const [online, setOnline] = useState<PlaceResult[]>();
  const [clues, setClues] = useState<Clues>();
  const [shots, setShots] = useState<ShootingResults>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const term = normalize(input);
  const local = useMemo(() => term && !description && !vision
    ? nearby.filter(item => normalize(item.title).includes(term)).slice(0, 4) : [], [term, description, vision, nearby]);
  const references = useMemo(() => {
    if (vision || (!clues && (description || term.length < 2))) return [];
    const matched = photoResults(photos, undefined, clues ?? namedPlace(input), online ?? []);
    return matched.filter(item => !local.some(place =>
      place.point[0] === item.point[0] && place.point[1] === item.point[1])).slice(0, 4);
  }, [clues, photos, online, local, term, description, input, vision]);

  useEffect(() => () => { pending.current?.abort(); inspect?.(); }, [inspect]);
  function stop() {
    pending.current?.abort();
    pending.current = null;
    setProgress("");
  }
  function reset() {
    stop();
    batches.current.clear();
    setOnline(undefined);
    setClues(undefined);
    setShots(undefined);
    inspect?.();
    setError("");
  }
  async function submit() {
    const text = input.trim();
    if (!text || pending.current || disabled) return;
    if (!error && (shots || (online && (online.length || references.length)))) {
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
      if (vision) {
        const result = await findShootingPoints(client, text, eligible, photos, signal, batches.current, setProgress);
        if (signal.aborted) return;
        setShots(result);
        setError(result.problem || "");
        inspect?.(result.landmarks[0], result.options[0]?.place);
        return;
      }
      setProgress(description ? "AI 正在提取地名、时间和画面线索…" : "正在搜索地图…");
      const intent: Clues = clues ?? (description ? await parseMapSearch(client, text, signal) : namedPlace(text));
      if (signal.aborted) return;
      setClues(intent);
      if (!intent.place) {
        setOnline([]);
        return;
      }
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
  const providers = [...online ?? [], ...shots?.landmarks ?? [], ...shots?.options.map(item => item.place) ?? []];
  const hasMap = providers.some(place => "provider" in place && place.provider === "osm");
  const hasWiki = providers.some(place => "provider" in place && place.provider === "wiki");
  return <div className="gm-search" role="search" aria-label="查找拍摄地点"
    onKeyDown={event => { if (event.key === "Escape") close(); }}>
    <div className="gm-inline">
      <input type="search" placeholder={vision ? "输入地名，如破边洲" : "输入地名、画面描述或照片名"}
        value={input} maxLength={searchLimit} disabled={disabled} aria-label="查找拍摄地点"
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
          setOpen(true);
        }} />
      {progress ? <button type="button" onClick={close}>停止</button> :
        <button type="button" className="gm-primary" disabled={!input.trim() || disabled} onClick={() => void submit()}>
          {vision ? "找拍摄点" : description ? "AI 查找" : "搜地图"}</button>}
    </div>
    <small>{vision
      ? "将结合 " + eligible.length + " 张照片查找拍摄点。AI 仅接收输入文字和去除元数据的缩略图，可能产生费用。地图服务只查询公共地名及其周边。"
      : description ? "仅将描述发给 AI，可能产生费用。地图服务只查询提取出的公共地名。"
      : "输入时先查图库。搜地图会将地名发送给 Photon，无结果时再查维基百科。"}
      {skipped > 0 && " 已跳过 " + skipped + " 张隐藏、私有、关闭 AI 或缺少素材的照片。"}</small>
    {!open && (shots || results > 0) && <button type="button" className="gm-link" disabled={disabled}
      onClick={() => setOpen(true)}>查看候选地点</button>}
    {open && (!!results || online || shots || error || progress) && <div className="gm-results">
      <div className="gm-between">
        <strong>{progress ? "查找地点" : shots ? "已识别 " + shots.shots.length + " 张照片" :
          results ? "选择候选地点，在地图上核对" : "地点搜索"}</strong>
        <button type="button" className="gm-link" onClick={close}>收起</button>
      </div>
      {terms.length > 0 && <div className="gm-clues" aria-label="识别到的检索条件">
        {terms.map((word, i) => <span key={i}>{word}</span>)}
      </div>}
      {progress && <small role="status">{progress}</small>}
      {error && <small role="alert">{error}</small>}
      {(!!shots || results > 0) && <div className="gm-candidates">
        {shots && <ShotResults result={shots} disabled={disabled || !!progress} inspect={inspect}
          choose={(place, ids) => { close(); selectShots?.(place, ids); }} />}
        {(local.length > 0 || references.length > 0) && <>
          <h3>图库与行程</h3>
          <PlaceRows items={[...local, ...references]} pick={pick} disabled={disabled} />
        </>}
        {hasMap && !shots && <h3>地图地点</h3>}
        {hasWiki && !shots && <h3>维基百科地点</h3>}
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
