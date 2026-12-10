import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import exifr from "exifr";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { insert, PatchEvent, set, setIfMissing, unset, useClient, useFormValue, type ArrayOfObjectsInputProps, type NumberInputProps, type ObjectInputProps } from "sanity";
import { addMapBasemap } from "../../src/lib/mapBasemap";
import { calculateMapRouteStats, formatRouteAscent, formatRouteDistance, formatRouteDuration, nearestTrackIndex, parseGpxTrack, resolveRouteStopPosition, trackPointsFromCoordinates } from "../../src/lib/mapRouteStats";
import { photoFilename, photoPageQuery, type PhotoCursor } from "./photoPageQuery";
import { usePhotoPages, useSearchTerm, type PhotoPage } from "./usePhotoPages";

type ReferenceItem = { _key: string; _ref?: string; _type?: string };
type TrackPointItem = { _key: string; latitude?: number; longitude?: number; elevationM?: number };
type StopItem = {
  _key: string;
  _type?: string;
  title?: string;
  localTitle?: string;
  trackIndex?: number;
  coordinate?: { latitude?: number; longitude?: number };
  photos?: ReferenceItem[];
};
type PhotoPreview = { _id: string; title?: string; imageUrl?: string; filename?: string; album?: { _id: string; title: string } };
type AlbumPreview = { _id: string; title: string; isVisible?: boolean };
const routePhotoFields = `title, "filename": ${photoFilename}, "imageUrl": image.asset->url`;
type RouteCoordinate = [number, number];
type RouteStatsValue = { distance?: string; duration?: string; ascent?: string };
type RoutePhotoIssue = { id: string; hidden: boolean };
const RouteStopTrackContext = createContext<{ track: RouteCoordinate[]; onChange: ArrayOfObjectsInputProps<StopItem>["onChange"] } | null>(null);

function keyFor(prefix: string, id = "item") {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return `${prefix}-${id.replace(/[^a-zA-Z0-9_-]/g, "-")}-${random}`;
}

function validCoordinate(latitude: unknown, longitude: unknown): latitude is number {
  return typeof latitude === "number" && Number.isFinite(latitude) && Math.abs(latitude) <= 90 && typeof longitude === "number" && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
}

function stopPosition(track: RouteCoordinate[], stop: StopItem) {
  return resolveRouteStopPosition(track, [stop.coordinate?.latitude, stop.coordinate?.longitude], stop.trackIndex);
}

export function MapRouteStopIndexInput(props: NumberInputProps) {
  const route = useContext(RouteStopTrackContext);
  const stopKey = props.path.at(-2);
  const handleChange: NumberInputProps["onChange"] = (event) => {
    const changes = PatchEvent.from(event);
    const patch = changes.patches.findLast((candidate) => candidate.path.length === 0);
    const index = patch?.type === "set" ? patch.value : undefined;
    const point = typeof index === "number" && Number.isInteger(index) ? route?.track[index] : undefined;
    if (!route || !point || typeof stopKey !== "object" || !("_key" in stopKey)) {
      props.onChange(event);
      return;
    }
    const [latitude, longitude] = point;
    const coordinate = set({ latitude, longitude }, [stopKey, "coordinate"]);
    route.onChange(changes.prefixAll("trackIndex").prefixAll(stopKey).append(coordinate));
  };
  return props.renderDefault({ ...props, onChange: handleChange });
}

export function MapRoutePhotosInput(props: ArrayOfObjectsInputProps<ReferenceItem>) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const readOnly = Boolean(props.readOnly);
  const selectedIdsKey = JSON.stringify([...new Set((props.value ?? []).flatMap(item => item._ref ? [item._ref] : []))]);
  const selectedIds = useMemo(() => JSON.parse(selectedIdsKey) as string[], [selectedIdsKey]);
  const [selectedPhotos, setSelectedPhotos] = useState<PhotoPreview[]>([]);
  const [albums, setAlbums] = useState<AlbumPreview[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState("");
  const [search, setSearch] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [albumAdding, setAlbumAdding] = useState(false);
  const [selectionError, setSelectionError] = useState("");
  const [albumError, setAlbumError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const value = useRef(props.value);
  value.current = props.value;
  const term = useSearchTerm(search);
  const open = pickerOpen && !readOnly;
  const readPage = useCallback((cursor: PhotoCursor | undefined, signal: AbortSignal) => {
    if (!open) return Promise.resolve({ rows: [], total: 0 });
    const where = `_type == "photo"${selectedAlbumId ? " && album._ref == $albumId" : ""}${term.trim() ? ` && (title match $search || ${photoFilename} match $search)` : ""}`;
    const { query, params } = photoPageQuery({
      where, order: "updated", params: { albumId: selectedAlbumId, search: `${term.trim()}*` },
    }, routePhotoFields, cursor);
    return client.fetch<PhotoPage<PhotoPreview & PhotoCursor>>(query, params, { perspective: "published", signal });
  }, [client, open, selectedAlbumId, term]);
  const page = usePhotoPages(readPage);
  const candidates = search === term ? page.rows : [];

  useEffect(() => {
    setSelectionError("");
    if (!selectedIds.length) { setSelectedPhotos([]); return; }
    const controller = new AbortController();
    client.fetch<PhotoPreview[]>(`*[_type == "photo" && _id in $selectedIds]{_id, ${routePhotoFields}}`, { selectedIds },
      { perspective: "published", signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSelectedPhotos(result); })
      .catch(() => { if (!controller.signal.aborted) setSelectionError("暂时无法读取已选照片。"); });
    return () => controller.abort();
  }, [client, selectedIds, attempt]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setAlbumError("");
    client.fetch<AlbumPreview[]>(`*[_type == "album" && isVisible != false] | order(sortOrder asc, title asc){_id, title}`, {},
      { perspective: "published", signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setAlbums(result); })
      .catch(() => { if (!controller.signal.aborted) setAlbumError("暂时无法读取相册。"); });
    return () => controller.abort();
  }, [client, open, attempt]);

  const selectedById = new Map([...page.rows, ...selectedPhotos].map(photo => [photo._id, photo]));
  const selected = selectedIds.map((id): PhotoPreview => selectedById.get(id) ?? { _id: id, title: id });
  const appendPhotos = (ids: string[]) => {
    const items = ids.map(id => ({ _key: keyFor("photo", id), _type: "reference", _ref: id }));
    if (items.length) props.onChange(PatchEvent.from([setIfMissing([]), insert(items, "after", [-1])]));
  };
  const togglePhoto = (id: string) => {
    const matching = (value.current ?? []).filter(item => item._ref === id);
    if (matching.length) props.onChange(PatchEvent.from(matching.map(({ _key }) => unset([{ _key }]))));
    else appendPhotos([id]);
  };
  const addWholeAlbum = async () => {
    if (readOnly || !selectedAlbumId) return;
    setAlbumAdding(true);
    setAlbumError("");
    try {
      const ids = await client.fetch<string[]>(`*[_type == "photo" && album._ref == $albumId] | order(_updatedAt desc, _id asc)._id`,
        { albumId: selectedAlbumId }, { perspective: "published" });
      const existing = new Set((value.current ?? []).map(item => item._ref));
      appendPhotos(ids.filter(id => !existing.has(id)));
    } catch {
      setAlbumError("无法添加整个相册，请重试。");
    } finally {
      setAlbumAdding(false);
    }
  };

  return (
    <div>
      <div style={{ marginBottom: 10, padding: 10, border: "1px solid #dbeafe", borderRadius: 7, background: "#eff6ff", color: "#1e3a8a", fontSize: 12, lineHeight: 1.55 }}>
        先在“照片 → 全部照片”上传或确认照片，再点击“添加照片”选择。选中后这里会直接显示缩略图；照片会跟随当前标注点显示在路线地图上。
      </div>
      {selectionError && <p role="status">{selectionError} <button type="button" onClick={() => setAttempt(count => count + 1)}>重试</button></p>}
      {selected.length ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 10, marginBottom: 12 }}>
          {selected.map((photo) => (
            <figure key={photo._id} style={{ position: "relative", margin: 0, overflow: "hidden", border: "1px solid #dfe3e8", borderRadius: 6, background: "#f7f8fa" }}>
              {photo.imageUrl ? <img src={`${photo.imageUrl}?w=320&q=75&auto=format`} alt="" loading="lazy" style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "cover" }} /> : <div style={{ aspectRatio: "4 / 3" }} />}
              <figcaption style={{ padding: "6px 7px", overflow: "hidden", fontSize: 11, textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{photo.title || photo.filename || "未命名照片"}</figcaption>
              {!readOnly ? <button type="button" onClick={() => togglePhoto(photo._id)} style={{ position: "absolute", top: 5, right: 5, width: 24, height: 24, border: 0, borderRadius: 999, background: "rgba(17,24,39,.78)", color: "#fff", cursor: "pointer" }} aria-label="移除照片">×</button> : null}
            </figure>
          ))}
        </div>
      ) : <p style={{ margin: "0 0 10px", color: "#6b7280", fontSize: 12 }}>还没有关联照片。</p>}
      {readOnly ? <p style={{ margin: "10px 0 0", color: "#92400e", fontSize: 12 }}>当前是已发布只读视图，不能添加或移除照片。请打开不带 <code>?perspective=published</code> 的 Studio 地址进行编辑。</p> : null}
      {!readOnly ? <button type="button" onClick={() => setPickerOpen((value) => !value)} style={{ minHeight: 36, padding: "0 12px", border: "1px solid #2563eb", borderRadius: 5, background: pickerOpen ? "#dbeafe" : "#fff", color: "#1d4ed8", cursor: "pointer", fontWeight: 600 }}>{pickerOpen ? "收起照片选择" : "添加照片"}</button> : null}
      {pickerOpen && !readOnly ? (
        <div style={{ marginTop: 10, padding: 10, border: "1px solid #dfe3e8", borderRadius: 7, background: "#fff" }}>
          <label style={{ display: "block", marginBottom: 6, color: "#374151", fontSize: 12, fontWeight: 700 }}>第一步：选择相册</label>
          <select aria-label="选择相册" disabled={albumAdding} value={selectedAlbumId} onChange={(event) => { setSelectedAlbumId(event.currentTarget.value); setSearch(""); }} style={{ boxSizing: "border-box", width: "100%", minHeight: 38, marginBottom: 10, padding: "0 9px", border: "1px solid #cbd5e1", borderRadius: 5, background: "#fff" }}>
            <option value="">全部相册</option>
            {albums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}
          </select>
          {albumError && <p role="status">{albumError} <button type="button" onClick={() => setAttempt(count => count + 1)}>刷新相册</button></p>}
          <button type="button" onClick={() => void addWholeAlbum()} disabled={!selectedAlbumId || albumAdding} style={{ minHeight: 36, marginBottom: 12, padding: "0 12px", border: "1px solid #0f766e", borderRadius: 5, background: !selectedAlbumId || albumAdding ? "#f1f5f9" : "#ccfbf1", color: !selectedAlbumId || albumAdding ? "#94a3b8" : "#0f766e", cursor: !selectedAlbumId || albumAdding ? "not-allowed" : "pointer", fontWeight: 700 }}>{albumAdding ? "正在添加相册…" : "添加整个相册"}</button>
          <label style={{ display: "block", marginBottom: 6, color: "#374151", fontSize: 12, fontWeight: 700 }}>第二步：选择相册里的图片</label>
          <input value={search} onChange={(event) => setSearch(event.currentTarget.value)} placeholder="搜索照片标题或文件名" style={{ boxSizing: "border-box", width: "100%", minHeight: 36, marginBottom: 10, padding: "0 9px", border: "1px solid #cbd5e1", borderRadius: 5 }} />
          {(page.loading || search !== term) && <p role="status" style={{ color: "#6b7280", fontSize: 12 }}>正在读取照片…</p>}
          {page.error && <p role="status">{page.error} <button type="button" onClick={() => void page.retry()}>重试</button></p>}
          {!page.loading && !page.error && search === term && !candidates.length && <p style={{ color: "#6b7280", fontSize: 12 }}>没有找到照片。</p>}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))", gap: 10, maxHeight: 420, overflow: "auto" }}>
            {candidates.map((photo) => {
              const checked = selectedIds.includes(photo._id);
              return <button type="button" key={photo._id} onClick={() => togglePhoto(photo._id)} style={{ position: "relative", padding: 0, overflow: "hidden", border: `2px solid ${checked ? "#2563eb" : "#e5e7eb"}`, borderRadius: 6, background: "#f7f8fa", textAlign: "left", cursor: "pointer" }} aria-pressed={checked}>
                {photo.imageUrl ? <img src={`${photo.imageUrl}?w=320&q=70&auto=format`} alt="" loading="lazy" style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "cover" }} /> : <div style={{ aspectRatio: "4 / 3" }} />}
                <span style={{ display: "block", padding: "6px 7px", overflow: "hidden", fontSize: 11, textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#374151" }}>{photo.title || photo.filename || "未命名照片"}</span>
                {checked ? <span style={{ position: "absolute", top: 5, right: 5, width: 22, height: 22, borderRadius: 999, background: "#2563eb", color: "#fff", textAlign: "center", lineHeight: "22px" }}>✓</span> : null}
              </button>;
            })}
          </div>
          {page.more && search === term && <button type="button" disabled={page.loading} onClick={() => void page.next()}>加载更多照片</button>}
        </div>
      ) : null}
    </div>
  );
}

export function MapRouteStatsInput(props: ObjectInputProps<RouteStatsValue>) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const trackFile = useFormValue(["trackFile"]) as { asset?: { _ref?: string } } | undefined;
  const trackPoints = useFormValue(["trackPoints"]) as TrackPointItem[] | undefined;
  const [summary, setSummary] = useState<ReturnType<typeof calculateMapRouteStats>>();
  const [source, setSource] = useState<"gpx" | "manual">();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const trackPointsKey = JSON.stringify(trackPoints ?? []);
  const assetId = trackFile?.asset?._ref;

  useEffect(() => {
    const manualPoints = trackPointsFromCoordinates(trackPoints ?? []);
    if (!assetId) {
      setLoading(false);
      setSummary(manualPoints.length >= 2 ? calculateMapRouteStats(manualPoints) : undefined);
      setSource(manualPoints.length >= 2 ? "manual" : undefined);
      setError(undefined);
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError(undefined);
    void client.fetch<string | null>(`*[_id == $assetId][0].url`, { assetId })
      .then(async (url) => {
        if (!url) return [];
        const requestUrl = typeof window !== "undefined" && new URL(url).origin !== window.location.origin
          ? `/api/gpx?url=${encodeURIComponent(url)}`
          : url;
        const response = await fetch(requestUrl);
        return response.ok ? parseGpxTrack(await response.text()) : [];
      })
      .then((gpxPoints) => {
        if (!active) return;
        if (gpxPoints.length >= 2) {
          setSummary(calculateMapRouteStats(gpxPoints));
          setSource("gpx");
          return;
        }
        setSummary(manualPoints.length >= 2 ? calculateMapRouteStats(manualPoints) : undefined);
        setSource(manualPoints.length >= 2 ? "manual" : undefined);
        setError(manualPoints.length >= 2 ? "GPX 中没有读取到至少两个有效轨迹点，当前显示手动轨迹点统计。" : "GPX 中没有读取到至少两个有效轨迹点。请重新上传文件或填写手动轨迹点。");
      })
      .catch(() => {
        if (!active) return;
        setSummary(manualPoints.length >= 2 ? calculateMapRouteStats(manualPoints) : undefined);
        setSource(manualPoints.length >= 2 ? "manual" : undefined);
        setError(manualPoints.length >= 2 ? "GPX 读取失败，当前显示手动轨迹点统计。" : "GPX 读取失败，请重新上传文件或填写手动轨迹点。");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [assetId, client, trackPoints, trackPointsKey]);

  const calculatedValues = summary ? {
    distance: formatRouteDistance(summary.distanceKm),
    ...(summary.ascentM === undefined ? {} : { ascent: formatRouteAscent(summary.ascentM) }),
    ...(formatRouteDuration(summary.durationSeconds) ? { duration: formatRouteDuration(summary.durationSeconds) } : {}),
  } : undefined;
  const summaryText = summary && calculatedValues
    ? `自动计算：${summary.pointCount.toLocaleString("en-US")} 个轨迹点 · ${calculatedValues.distance} km · ${calculatedValues.ascent ?? "—"} m 爬升${calculatedValues.duration ? ` · ${calculatedValues.duration} 用时` : ""}（${source === "gpx" ? "GPX" : "手动轨迹点"}）`
    : "上传 GPX 后会自动计算距离、累计爬升和记录用时；没有 GPX 时也会根据手动轨迹点计算距离。";
  const applyCalculated = () => {
    if (loading || !calculatedValues || props.readOnly) return;
    props.onChange(set({ ...(props.value ?? {}), ...calculatedValues }));
  };

  return (
    <div>
      <div lang="zh-CN" translate="no" style={{ marginBottom: 10, padding: 10, border: "1px solid #dbeafe", borderRadius: 7, background: "#eff6ff", color: "#1e3a8a", fontSize: 12, lineHeight: 1.6 }}>
        <div role="status">{loading ? "正在读取 GPX 并计算路线统计…" : summaryText}</div>
        {error ? <div style={{ marginTop: 5, color: "#9a3412" }}>{error}</div> : null}
        {calculatedValues && !loading && !props.readOnly ? <button type="button" onClick={applyCalculated} style={{ display: "block", marginTop: 8, minHeight: 30, padding: "0 9px", border: "1px solid #2563eb", borderRadius: 5, background: "#fff", color: "#1d4ed8", cursor: "pointer", fontWeight: 600 }}>将计算值写入下方统计字段</button> : null}
      </div>
      {props.renderDefault(props)}
    </div>
  );
}

export function MapRouteStopsInput(props: ArrayOfObjectsInputProps<StopItem>) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const readOnly = Boolean(props.readOnly);
  const trackFile = useFormValue(["trackFile"]) as { asset?: { _ref?: string } } | undefined;
  const trackPoints = useFormValue(["trackPoints"]) as TrackPointItem[] | undefined;
  const [track, setTrack] = useState<RouteCoordinate[]>([]);
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string>();
  const [activeStopKey, setActiveStopKey] = useState<string>();
  const [albums, setAlbums] = useState<AlbumPreview[]>([]);
  const [albumId, setAlbumId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<string>();
  const [uploadError, setUploadError] = useState<string>();
  const [photoIssues, setPhotoIssues] = useState<{ missing: number; hidden: number }>({ missing: 0, hidden: 0 });
  const mapElementRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const valueRef = useRef(props.value);
  const onChangeRef = useRef(props.onChange);
  const trackPointsKey = JSON.stringify(trackPoints ?? []);
  const routePhotoIds = useMemo(() => Array.from(new Set((props.value ?? []).flatMap((stop) => (stop.photos ?? []).map((photo) => photo._ref).filter((id): id is string => Boolean(id))))), [props.value]);
  const routePhotoIdsKey = routePhotoIds.join("|");
  valueRef.current = props.value;
  onChangeRef.current = props.onChange;

  useEffect(() => {
    const manualTrack = (trackPoints ?? []).flatMap((point) => validCoordinate(point.latitude, point.longitude) ? [[point.latitude, point.longitude] as RouteCoordinate] : []);
    const assetId = trackFile?.asset?._ref;
    if (!assetId) { setTrackLoading(false); setTrackError(undefined); setTrack(manualTrack); return undefined; }
    let active = true;
    setTrackLoading(true);
    setTrackError(undefined);
    void client.fetch<string | null>(`*[_id == $assetId][0].url`, { assetId })
      .then(async (url) => {
        if (!url) return manualTrack;
        const requestUrl = typeof window !== "undefined" && new URL(url).origin !== window.location.origin
          ? `/api/gpx?url=${encodeURIComponent(url)}`
          : url;
        const response = await fetch(requestUrl);
        return response.ok ? parseGpxTrack(await response.text()).map((point) => [point.latitude, point.longitude] as RouteCoordinate) : manualTrack;
      })
      .then((nextTrack) => {
        if (!active) return;
        if (nextTrack.length >= 2) {
          setTrack(nextTrack);
          return;
        }
        setTrack(manualTrack);
        setTrackError(manualTrack.length >= 2 ? "GPX 中没有读取到至少两个有效轨迹点，当前使用手动轨迹点。" : "GPX 中没有读取到至少两个有效轨迹点，请重新上传或填写手动轨迹点。");
      })
      .catch(() => { if (active) { setTrack(manualTrack); setTrackError(manualTrack.length >= 2 ? "GPX 读取失败，当前使用手动轨迹点。" : "GPX 读取失败，请重新上传或填写手动轨迹点。"); } })
      .finally(() => { if (active) setTrackLoading(false); });
    return () => { active = false; };
  }, [client, trackFile?.asset?._ref, trackPoints, trackPointsKey]);

  const addStopAt = useCallback((trackIndex: number) => {
    if (readOnly) return;
    const next: StopItem = { _key: keyFor("stop"), _type: "object", title: "新标注点", localTitle: "", trackIndex, coordinate: track[trackIndex] ? { latitude: track[trackIndex][0], longitude: track[trackIndex][1] } : {} };
    onChangeRef.current(set([...(valueRef.current ?? []), next]));
    setActiveStopKey(next._key);
  }, [readOnly, track]);
  const addStop = useCallback(() => addStopAt(0), [addStopAt]);
  const invalidTrackIndexCount = (props.value ?? []).filter((stop) => Number.isInteger(stop.trackIndex) && track.length > 0 && (stop.trackIndex as number) >= track.length).length;
  const negativeTrackIndexCount = (props.value ?? []).filter((stop) => Number.isInteger(stop.trackIndex) && (stop.trackIndex as number) < 0).length;
  const indexedStops = (props.value ?? []).flatMap((stop) => stopPosition(track, stop) ?? []);
  const outOfOrderStopCount = indexedStops.reduce((count, stop, index) => index > 0 && stop.trackIndex < indexedStops[index - 1].trackIndex ? count + 1 : count, 0);
  const distantStopCount = track.length >= 2 ? (props.value ?? []).filter((stop) => {
    if (Number.isInteger(stop.trackIndex) || !validCoordinate(stop.coordinate?.latitude, stop.coordinate?.longitude)) return false;
    return Math.min(...track.map(([latitude, longitude]) => ((latitude - stop.coordinate!.latitude!) ** 2 + (longitude - stop.coordinate!.longitude!) ** 2))) > 0.0002;
  }).length : 0;

  useEffect(() => {
    if (!routePhotoIds.length) { setPhotoIssues({ missing: 0, hidden: 0 }); return undefined; }
    let active = true;
    void client.fetch<RoutePhotoIssue[]>(`*[_type == "photo" && _id in $photoIds]{ "id": _id, "hidden": isHidden == true }`, { photoIds: routePhotoIds })
      .then((result) => {
        if (!active) return;
        const returnedIds = new Set(result.map((photo) => photo.id));
        setPhotoIssues({ missing: routePhotoIds.filter((id) => !returnedIds.has(id)).length, hidden: result.filter((photo) => photo.hidden).length });
      })
      .catch(() => { if (active) setPhotoIssues({ missing: 0, hidden: 0 }); });
    return () => { active = false; };
  }, [client, routePhotoIds, routePhotoIdsKey]);

  useEffect(() => {
    if (!activeStopKey) return undefined;
    let active = true;
    void client.fetch<AlbumPreview[]>(`*[_type == "album" && isVisible != false] | order(sortOrder asc, title asc){ _id, title, isVisible }`)
      .then((result) => { if (active) setAlbums(result); })
      .catch(() => { if (active) setAlbums([]); });
    return () => { active = false; };
  }, [activeStopKey, client]);

  const uploadPhotoAtActiveStop = useCallback(async (file: File) => {
    if (readOnly || !activeStopKey) return;
    const stop = (valueRef.current ?? []).find((item) => item._key === activeStopKey);
    if (!stop) return;
    setUploading(true);
    setUploadMessage(undefined);
    setUploadError(undefined);
    try {
      const gps = await exifr.gps(file).catch(() => undefined) as { latitude?: number; longitude?: number } | undefined;
      const gpsCoordinate = validCoordinate(gps?.latitude, gps?.longitude) ? [gps.latitude, gps.longitude] as RouteCoordinate : undefined;
      const clickedCoordinate = stopPosition(track, stop)?.coordinate;
      const coordinate = gpsCoordinate ?? clickedCoordinate;
      if (!coordinate) throw new Error("当前标注点没有有效地图位置，请先点击路线设置位置。");
      const asset = await client.assets.upload("image", file, { filename: file.name, contentType: file.type || "image/jpeg" });
      const sourceFilename = file.name.trim() || "map-photo.jpg";
      const baseSlug = sourceFilename.replace(/\.[^.]+$/, "").normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "map-photo";
      const duplicateSlug = await client.fetch<number>(`count(*[_type == "photo" && slug.current == $slug])`, { slug: baseSlug });
      const slug = duplicateSlug ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;
      const created = await client.create({
        _type: "photo",
        title: sourceFilename.replace(/\.[^.]+$/, "") || "地图照片",
        slug: { _type: "slug", current: slug },
        image: { _type: "image", asset: { _type: "reference", _ref: asset._id } },
        altText: sourceFilename,
        sourceFilename,
        geo: { latitude: coordinate[0], longitude: coordinate[1], source: gpsCoordinate ? "exif" : "manual", visibility: "exact" },
        isHidden: false,
        isHero: false,
        isFeatured: false,
        ...(albumId ? { album: { _type: "reference", _ref: albumId } } : {}),
      });
      const nextStops = (valueRef.current ?? []).map((item) => {
        if (item._key !== activeStopKey) return item;
        const nextPhoto = { _key: keyFor("photo", created._id), _type: "reference", _ref: created._id };
        const nextItem = { ...item, photos: [...(item.photos ?? []), nextPhoto] };
        if (gpsCoordinate) {
          const { trackIndex: _trackIndex, ...withoutTrackIndex } = nextItem;
          return { ...withoutTrackIndex, coordinate: { latitude: coordinate[0], longitude: coordinate[1] } };
        }
        return { ...nextItem, coordinate: { latitude: coordinate[0], longitude: coordinate[1] } };
      });
      onChangeRef.current(set(nextStops));
      setUploadMessage(gpsCoordinate ? "照片已上传；已读取照片 GPS，并将标注移动到照片位置。" : "照片已上传，并已放到你点击的路线位置。");
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "照片上传失败，请重试。");
    } finally {
      setUploading(false);
    }
  }, [activeStopKey, albumId, client, readOnly, track]);

  useEffect(() => {
    const element = mapElementRef.current;
    if (!element || track.length < 2 || mapRef.current) return undefined;
    const map = L.map(element, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
    addMapBasemap(map);
    const routeLayer = L.polyline(track, { color: "#2563eb", weight: 5, opacity: 0.85 }).addTo(map);
    map.fitBounds(routeLayer.getBounds(), { padding: [24, 24] });
    routeLayer.on("click", (event: L.LeafletMouseEvent) => {
      L.DomEvent.stopPropagation(event);
      addStopAt(nearestTrackIndex(track, [event.latlng.lat, event.latlng.lng]));
    });
    mapRef.current = map;
    routeLayerRef.current = routeLayer;
    markersLayerRef.current = L.layerGroup().addTo(map);
    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, [addStopAt, track]);

  useEffect(() => {
    const markers = markersLayerRef.current;
    if (!markers || !track.length) return;
    markers.clearLayers();
    (props.value ?? []).forEach((stop, index) => {
      const point = stopPosition(track, stop)?.coordinate;
      if (!point) return;
      const marker = L.circleMarker(point, { radius: 8, color: "#fff", weight: 2, fillColor: "#b42318", fillOpacity: 1 }).bindTooltip(`${index + 1}. ${stop.title || "未命名标注点"}`);
      marker.on("click", () => setActiveStopKey(stop._key));
      marker.addTo(markers);
    });
  }, [props.value, track]);

  return (
    <div>
      <div style={{ marginBottom: 10, padding: 10, border: "1px solid #dcfce7", borderRadius: 7, background: "#f0fdf4", color: "#166534", fontSize: 12, lineHeight: 1.6 }}>
        点击下面地图上的路线即可新增标注点，系统会自动计算轨迹点索引。新增后展开标注点，填写名称并点击“添加照片”；照片会显示在刚才点击的位置。也可以手动填写轨迹点索引或经纬度。
      </div>
      {trackLoading ? <p style={{ margin: "0 0 10px", color: "#6b7280", fontSize: 12 }}>正在读取 GPX 路线…</p> : null}
      {trackError ? <p role="alert" style={{ margin: "0 0 10px", padding: 10, border: "1px solid #fed7aa", borderRadius: 7, background: "#fff7ed", color: "#9a3412", fontSize: 12, lineHeight: 1.5 }}>{trackError}</p> : null}
      {invalidTrackIndexCount || negativeTrackIndexCount ? <p role="alert" style={{ margin: "0 0 10px", padding: 10, border: "1px solid #fecaca", borderRadius: 7, background: "#fef2f2", color: "#b42318", fontSize: 12, lineHeight: 1.5 }}>{invalidTrackIndexCount + negativeTrackIndexCount} 个标注点的轨迹索引超出当前轨迹范围。地图会优先使用已保存的坐标，仅有索引的标注点会暂时贴到最近的端点。</p> : null}
      {outOfOrderStopCount ? <p role="alert" style={{ margin: "0 0 10px", padding: 10, border: "1px solid #fed7aa", borderRadius: 7, background: "#fff7ed", color: "#9a3412", fontSize: 12, lineHeight: 1.5 }}>{outOfOrderStopCount} 处标注点顺序与路线方向不一致；请按轨迹点索引从小到大排列。第一处和最后一处标注也可帮助确认 GPX 起点与终点方向。</p> : null}
      {distantStopCount ? <p role="alert" style={{ margin: "0 0 10px", padding: 10, border: "1px solid #fed7aa", borderRadius: 7, background: "#fff7ed", color: "#9a3412", fontSize: 12, lineHeight: 1.5 }}>{distantStopCount} 个未绑定轨迹索引的标注点距离路线较远；请点击路线重新放置，或填写正确的轨迹点索引。</p> : null}
      {photoIssues.missing || photoIssues.hidden ? <p role="alert" style={{ margin: "0 0 10px", padding: 10, border: "1px solid #fed7aa", borderRadius: 7, background: "#fff7ed", color: "#9a3412", fontSize: 12, lineHeight: 1.5 }}>{photoIssues.missing ? `${photoIssues.missing} 个照片引用已失效` : ""}{photoIssues.missing && photoIssues.hidden ? "；" : ""}{photoIssues.hidden ? `${photoIssues.hidden} 张关联照片已隐藏` : ""}。请检查标注点中的照片引用后再发布。</p> : null}
      {track.length >= 2 ? <div style={{ position: "relative", marginBottom: 12, overflow: "hidden", border: "1px solid #cbd5e1", borderRadius: 8 }}>
        <div ref={mapElementRef} style={{ width: "100%", height: 320, background: "#e5eef5" }} />
        <div style={{ position: "absolute", left: 10, bottom: 10, zIndex: 500, padding: "5px 8px", borderRadius: 5, background: "rgba(255,255,255,.94)", color: "#334155", fontSize: 12, boxShadow: "0 1px 4px rgba(15,23,42,.18)" }}>点击蓝色路线添加标注点 · 已有标注点为红色</div>
      </div> : <p style={{ margin: "0 0 10px", padding: 10, border: "1px dashed #cbd5e1", borderRadius: 7, color: "#6b7280", fontSize: 12 }}>请先上传 GPX 文件，或在“手动轨迹点”中填写至少两个坐标，地图预览会显示在这里。</p>}
      {activeStopKey ? <div style={{ marginBottom: 12, padding: 12, border: "1px solid #bfdbfe", borderRadius: 8, background: "#eff6ff" }}>
        <strong style={{ display: "block", marginBottom: 6, color: "#1e3a8a", fontSize: 13 }}>给当前标注点上传照片</strong>
        <p style={{ margin: "0 0 10px", color: "#475569", fontSize: 12, lineHeight: 1.5 }}>照片有 GPS 时优先使用照片 GPS；没有 GPS 时使用你刚才点击的路线位置。</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select value={albumId} onChange={(event) => setAlbumId(event.currentTarget.value)} disabled={uploading || readOnly} style={{ minHeight: 36, minWidth: 180, padding: "0 8px", border: "1px solid #cbd5e1", borderRadius: 5, background: "#fff" }}>
            <option value="">不指定相册</option>
            {albums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}
          </select>
          <button type="button" onClick={() => uploadInputRef.current?.click()} disabled={uploading || readOnly} style={{ minHeight: 36, padding: "0 12px", border: 0, borderRadius: 5, background: uploading || readOnly ? "#94a3b8" : "#2563eb", color: "#fff", cursor: uploading || readOnly ? "not-allowed" : "pointer", fontWeight: 700 }}>{uploading ? "正在上传…" : "选择图片并上传到此点"}</button>
          <input ref={uploadInputRef} type="file" accept="image/*" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void uploadPhotoAtActiveStop(file); }} />
        </div>
        {uploadMessage ? <p style={{ margin: "8px 0 0", color: "#166534", fontSize: 12 }}>{uploadMessage}</p> : null}
        {uploadError ? <p style={{ margin: "8px 0 0", color: "#b42318", fontSize: 12 }}>{uploadError}</p> : null}
      </div> : null}
      {readOnly ? <p style={{ margin: "0 0 10px", color: "#92400e", fontSize: 12 }}>当前是已发布只读视图，不能新增标注点。请打开不带 <code>?perspective=published</code> 的 Studio 地址进行编辑。</p> : <button type="button" onClick={addStop} style={{ minHeight: 38, marginBottom: 10, padding: "0 13px", border: 0, borderRadius: 5, background: "#166534", color: "#fff", cursor: "pointer", fontWeight: 700 }}>＋ 新增标注点</button>}
      <RouteStopTrackContext.Provider value={{ track: trackLoading ? [] : track, onChange: props.onChange }}>
        {props.renderDefault(props)}
      </RouteStopTrackContext.Provider>
    </div>
  );
}

export function CollapsedTrackPointsInput(props: ArrayOfObjectsInputProps<TrackPointItem>) {
  const [expanded, setExpanded] = useState(false);
  const count = props.value?.length ?? 0;

  return (
    <div>
      <button type="button" onClick={() => setExpanded((value) => !value)} style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", minHeight: 42, padding: "0 10px", border: "1px solid #dfe3e8", borderRadius: 5, background: "#f7f8fa", color: "#3b4148", cursor: "pointer", fontSize: 13 }}>
        <span>手动轨迹点 · {count} 个坐标</span>
        <strong>{expanded ? "收起" : "展开"}</strong>
      </button>
      {expanded ? <div style={{ marginTop: 10 }}>{props.renderDefault(props)}</div> : <p style={{ margin: "8px 0 0", color: "#6b7280", fontSize: 12 }}>轨迹点默认收起；上传 GPX 后通常不需要逐点编辑。</p>}
    </div>
  );
}
