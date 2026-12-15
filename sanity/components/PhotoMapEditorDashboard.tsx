import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import exifr from "exifr";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useClient } from "sanity";
import { addMapBasemap } from "../../src/lib/mapBasemap";
import { captureDate } from "../../src/lib/captureTime";
import { appendRouteStopPhotos, updateMapPhotoAlbums } from "./photoMapMutations";

import { captureLocal, mapPreview, type MapVisibility } from "./importPolicy";
import { MapPrecision } from "./ImportPrivacy";
import { writeReadyRecords } from "./photoImportRecords";
import { photoReferenceSourcesQuery, referenceSourceLabel, type PhotoReferenceSource } from "./photoReferenceSources";
import { matchingSuggestion, type MapCandidate, type MapSuggestion } from "./mapSuggestionRequest";
import { useMapSuggestions } from "./useMapSuggestions";
import { usePendingMapPhotos } from "./usePendingMapPhotos";
import { adjustReview, chooseReviews, currentReviews, reviewPoint, type ReviewPin, type ReviewSelection } from "./mapReviewSelection";
import { MapPlacePicker } from "./MapPlacePicker";
import type { SearchPhoto } from "./mapPhotoSearch";
import type { PlaceResult } from "./mapPlaceSearch";
import {
  displayPrecision, parseLocation, photoCoordinate, reusablePoint, saveMapSuggestions, savePhotoPositions, saveShootingPositions, validCoordinate,
  type Coordinate, type Geo, type PositionBatch, type PrecisionChoice,
} from "./photoMapPosition";
import "./importPanels.css";
import "./photoMapEditor.css";

const confidenceLabels = { high: "高", medium: "中", low: "低" };
const mapPhotoFields = `{ _id, title, sourceFilename, location, geo, isHidden, date, capturedLocal, aiEnabled,
  subjects, conditions, caption, altText, "assetDate":image.asset->metadata.exif.DateTimeOriginal,
  "assetId": image.asset._ref, spot, "placeTitle": place->title, album->{_id, title}, "imageUrl": image.asset->url }`;
const precisionLabels = { private: "不在地图显示", approximate: "近似区域", exact: "精确位置" };
type Album = { _id: string; title: string };
type Photo = MapCandidate & SearchPhoto;
type MapRouteStop = { _key: string; title?: string };
type MapRoute = { _id: string; title: string; color?: string; trackUrl?: string; trackPoints?: { latitude?: number; longitude?: number }[]; stops?: MapRouteStop[] };
type LocatedRoute = MapRoute & { track: Coordinate[] };

async function loadRoute(route: MapRoute, signal: AbortSignal): Promise<LocatedRoute> {
  const manualTrack = (route.trackPoints ?? []).flatMap((point) => validCoordinate(point.latitude, point.longitude) ? [[point.latitude, point.longitude] as Coordinate] : []);
  if (route.trackUrl) {
    try {
      const url = new URL(route.trackUrl, window.location.origin);
      const requestUrl = url.origin === window.location.origin ? url.href : `/api/gpx?url=${encodeURIComponent(url.href)}`;
      const response = await fetch(requestUrl, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
      if (!response.ok) throw new Error("无法读取 GPX");
      const document = new DOMParser().parseFromString(await response.text(), "application/xml");
      const track = Array.from(document.getElementsByTagNameNS("*", "trkpt")).flatMap((point) => {
        const latitude = point.getAttribute("lat");
        const longitude = point.getAttribute("lon");
        return latitude !== null && longitude !== null && validCoordinate(Number(latitude), Number(longitude)) ? [[Number(latitude), Number(longitude)] as Coordinate] : [];
      });
      if (track.length >= 2) return { ...route, track };
    } catch (reason) {
      if (signal.aborted || manualTrack.length < 2) throw reason;
    }
  }
  if (manualTrack.length < 2) throw new Error("路线缺少有效轨迹");
  return { ...route, track: manualTrack };
}

function routeColor(route: MapRoute, index: number) {
  return route.color || ["#2563eb", "#0f766e", "#9333ea", "#c2410c"][index % 4];
}

function formatLocation([latitude, longitude]: Coordinate) {
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
}

function ReviewPhoto({ photo, label }: { photo: Photo; label: string }) {
  const [failed, setFailed] = useState(false);
  const name = photo.title || photo.sourceFilename || "未命名照片";
  return <figure>
    {photo.imageUrl && !failed
      ? <img src={`${photo.imageUrl}?w=420&h=300&fit=max&auto=format`} alt={name} onError={() => setFailed(true)} />
      : <small>无法预览</small>}
    <figcaption title={name}>{label} · {name}</figcaption>
  </figure>;
}

function slugFor(value: string) {
  return value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 80) || `map-photo-${Date.now().toString(36)}`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character] ?? character);
}

function photoTooltip(photo: Photo) {
  const title = escapeHtml(photo.title || photo.sourceFilename || "未命名照片");
  const image = photo.imageUrl ? `<img src="${escapeHtml(`${photo.imageUrl}?w=260&q=78&auto=format`)}" alt="" style="display:block;width:180px;height:120px;object-fit:cover;border-radius:5px;margin-bottom:6px" />` : "";
  return `<div style="min-width:180px;font-size:12px;font-weight:600;color:#1f2937">${image}<span>${title}</span></div>`;
}

function photoPopup(photo: Photo) {
  const title = escapeHtml(photo.title || photo.sourceFilename || "未命名照片");
  const image = photo.imageUrl ? `<img src="${escapeHtml(`${photo.imageUrl}?w=320&q=80&auto=format`)}" alt="" style="display:block;width:210px;height:140px;object-fit:cover;border-radius:5px;margin-bottom:7px" />` : "";
  return `<div style="min-width:210px;color:#1f2937">${image}<strong style="display:block;margin-bottom:8px;font-size:12px">${title}</strong><div style="display:flex;gap:6px"><button type="button" data-photo-map-remove="true" style="padding:6px 8px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;color:#475569;cursor:pointer;font-size:11px">删除地图标记</button><button type="button" data-photo-map-delete="true" style="padding:6px 8px;border:1px solid #fecaca;border-radius:4px;background:#fff1f2;color:#b42318;cursor:pointer;font-size:11px">删除照片</button></div></div>`;
}

export function PhotoMapEditorDashboard() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const suggestions = useMapSuggestions(client);
  const mapElementRef = useRef<HTMLDivElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const searchLayer = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const routesLayerRef = useRef<L.LayerGroup | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasAutoFitRef = useRef(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [upload, setUpload] = useState<{ file: File; gps?: Coordinate; id: string; date?: string; capturedLocal?: string }>();
  const [source, setSource] = useState<"map" | "gps">("map");
  const [precision, setPrecision] = useState<MapVisibility>("exact");
  const [hidden, setHidden] = useState(true);
  const [photoTotal, setPhotoTotal] = useState(0);
  const [photoOffset, setPhotoOffset] = useState(0);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [routes, setRoutes] = useState<LocatedRoute[]>([]);
  const [routesLoading, setRoutesLoading] = useState(true);
  const [routesError, setRoutesError] = useState<string>();
  const [mode, setMode] = useState<"existing" | "upload">("existing");
  const [includeHidden, setIncludeHidden] = useState(false);
  const [manualTarget, setTarget] = useState<ReviewPin & { review?: string }>();
  const [shooting, setShooting] = useState<{ focused: string; pins: Map<string, ReviewPin> }>();
  const [ignorePreview, setIgnorePreview] = useState(false);
  const [manual, setManual] = useState<[string, string]>();
  const [choice, setChoice] = useState<PrecisionChoice>("keep");
  const [albumId, setAlbumId] = useState("");
  const [search, setSearch] = useState("");
  const [photoFilter, setPhotoFilter] = useState<"all" | "located" | "unlocated" | "suggested">("all");
  const [manualIds, setBulkSelectedIds] = useState<string[]>([]);
  const [reviewSelection, setReviewSelection] = useState<ReviewSelection>(new Map());
  const [bulkAlbumId, setBulkAlbumId] = useState("");
  const [bulkRouteId, setBulkRouteId] = useState("");
  const [bulkRouteStopKey, setBulkRouteStopKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  const matches = useMemo(() => {
    const index = new Map<string, MapSuggestion>();
    for (const photo of photos) {
      const job = matchingSuggestion(photo, suggestions.tasks.get(photo._id));
      if (job) index.set(photo._id, job);
    }
    return index;
  }, [photos, suggestions.tasks]);
  const reviewing = mode === "existing" && photoFilter === "suggested";
  const checkedReviews = useMemo(() => currentReviews(reviewSelection, matches), [reviewSelection, matches]);
  const active = reviewing ? checkedReviews.at(-1) : undefined;
  const bulkSelectedIds = useMemo(() => reviewing ? checkedReviews.map(row => row.review.photoId) : manualIds,
    [reviewing, checkedReviews, manualIds]);
  const selectedPhotoId = bulkSelectedIds.length === 1 ? bulkSelectedIds[0] : "";
  const selectedPhoto = photos.find(photo => photo._id === selectedPhotoId);
  const original = useMemo(() => selectedPhoto && photoCoordinate(selectedPhoto), [selectedPhoto]);
  const shotId = mode === "existing" && !reviewing ? shooting?.focused : undefined;
  const currentId = active?.review.photoId ?? shotId ?? selectedPhotoId;
  const activePhoto = photos.find(photo => photo._id === currentId);
  const job = active?.review ?? matches.get(selectedPhotoId);
  const review = mode === "existing" && job?.status === "complete" ? job : undefined;
  const target = reviewing ? active?.pin : shotId ? shooting?.pins.get(shotId) : manualTarget;
  // The map click listener lives for the lifetime of the map. Bind every edit
  // (click, drag, search or typed point) to the suggestion being reviewed.
  const editRef = useRef({ reviewing, review, shotId });
  useEffect(() => { editRef.current = { reviewing, review, shotId }; }, [reviewing, review, shotId]);
  const proposal = review?.suggestion;
  const suggested = useMemo<Coordinate | undefined>(() => proposal
    ? [proposal.latitude, proposal.longitude] : undefined, [proposal]);
  const preview = !shotId && !ignorePreview && !manual && !target ? suggested : undefined;
  const coordinate = !reviewing && manualTarget?.review && manualTarget.review !== review?.runId
    ? undefined : target?.point ?? preview;
  const destination = source === "gps" ? upload?.gps : coordinate;
  const gpsActive = mode === "upload" && source === "gps" && !!upload?.gps;
  const pin = mode === "upload" ? destination : (coordinate ?? original);
  const visiblePhotos = useMemo(() => includeHidden ? photos : photos.filter(photo => !photo.isHidden), [includeHidden, photos]);
  const placePin = useCallback((point: Coordinate, name?: string, estimated?: boolean) => {
    const edit = editRef.current;
    if (edit.shotId) {
      const id = edit.shotId;
      setShooting(current => current?.focused === id
        ? { focused: id, pins: new Map(current.pins).set(id, { point, name, estimated }) } : current);
    } else if (edit.reviewing) {
      const current = edit.review;
      if (!current) return;
      setReviewSelection(rows => adjustReview(rows, current, { point, name, estimated }));
    } else {
      setTarget({ point, name, review: edit.review?.runId, estimated });
    }
    setManual(undefined);
    setSource("map");
    setMessage(undefined);
    setError(undefined);
    hasAutoFitRef.current = true;
  }, []);

  const selectPhotos = useCallback((ids: string[]) => {
    setShooting(undefined);
    setBulkSelectedIds(ids);
    setReviewSelection(new Map());
    setTarget(current => current?.review ? undefined : current);
    setIgnorePreview(false);
    setChoice("keep");
    setManual(undefined);
  }, []);

  const loadContent = useCallback(async () => {
    setLoading(true);
    try {
      const [photoResult, albumResult] = await Promise.all([
        client.fetch<Photo[]>(`*[_type == "photo" && defined(image.asset)] | order(_updatedAt desc)[0...500]${mapPhotoFields}`),
        client.fetch<Album[]>(`*[_type == "album" && isVisible != false] | order(sortOrder asc, title asc){ _id, title }`),
      ]);
      const total = await client.fetch<number>(`count(*[_type == "photo" && defined(image.asset)])`);
      setPhotos(photoResult);
      setPhotoTotal(total);
      setPhotoOffset(photoResult.length);
      setAlbums(albumResult);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法读取地图照片，请刷新重试。");
    } finally {
      setLoading(false);
    }
  }, [client]);

  useEffect(() => { void loadContent(); }, [loadContent]);

  const loadMissing = useCallback(async (ids: string[]) => {
    const rows = await client.fetch<Photo[]>(
      `*[_type == "photo" && _id in $ids && defined(image.asset)]${mapPhotoFields}`,
      { ids }, { useCdn: false, perspective: "published" },
    );
    if (!rows.length) return;
    setPhotos(current => {
      const known = new Set(current.map(photo => photo._id));
      return [...current, ...rows.filter(photo => !known.has(photo._id))];
    });
  }, [client]);
  usePendingMapPhotos(client, suggestions.tasks, photos, loading, loadMissing);

  const loadMorePhotos = async () => {
    if (loadingMore || photoOffset >= photoTotal) return;
    setLoadingMore(true);
    setError(undefined);
    try {
      const next = await client.fetch<Photo[]>(`*[_type == "photo" && defined(image.asset)] | order(_updatedAt desc)[${photoOffset}...${photoOffset + 500}]${mapPhotoFields}`);
      setPhotos((current) => [...current, ...next.filter((photo) => !current.some((item) => item._id === photo._id))]);
      setPhotoOffset((current) => current + next.length);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法继续读取照片，请重试。");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setRoutesLoading(true);
    setRoutesError(undefined);
    void client.fetch<MapRoute[]>(`*[_type == "mapRoute" && isVisible != false] | order(_updatedAt desc){ _id, title, color, "trackUrl": trackFile.asset->url, trackPoints[]{ latitude, longitude }, stops[]{ _key, title } }`)
      .then(async (records) => {
        const results = await Promise.allSettled(records.map((route) => loadRoute(route, controller.signal)));
        if (controller.signal.aborted) return;
        setRoutes(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
        const failed = results.filter((result) => result.status === "rejected").length;
        if (failed) setRoutesError(`${failed} 条路线未能加载，请刷新重试。`);
      })
      .catch(() => { if (!controller.signal.aborted) setRoutesError("无法读取地图路线，请刷新重试。"); })
      .finally(() => { if (!controller.signal.aborted) setRoutesLoading(false); });
    return () => controller.abort();
  }, [client]);

  useEffect(() => {
    const element = mapElementRef.current;
    if (!element || mapRef.current) return undefined;
    const map = L.map(element, { zoomControl: true, attributionControl: true });
    addMapBasemap(map);
    map.setView([22.35, 114.17], 10);
    map.on("click", (event: L.LeafletMouseEvent) => {
      const pos = event.latlng.wrap();
      placePin([pos.lat, pos.lng]);
    });
    mapRef.current = map;
    searchLayer.current = L.layerGroup().addTo(map);
    routesLayerRef.current = L.layerGroup().addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => map.invalidateSize({ animate: false })) : undefined;
    resizeObserver?.observe(element);
    requestAnimationFrame(() => map.invalidateSize({ animate: false }));
    const delayedResize = window.setTimeout(() => map.invalidateSize({ animate: false }), 400);
    return () => { resizeObserver?.disconnect(); window.clearTimeout(delayedResize); map.remove(); mapRef.current = null; markersRef.current = null; routesLayerRef.current = null; searchLayer.current = null; };
  }, [placePin]);

  const inspect = useCallback((landmark?: PlaceResult, viewpoint?: PlaceResult) => {
    const map = mapRef.current;
    const layer = searchLayer.current;
    layer?.clearLayers();
    if (!landmark || !layer || !map) return;
    hasAutoFitRef.current = true;
    for (const place of [landmark, viewpoint]) {
      if (!place) continue;
      const subject = place === landmark;
      L.circleMarker(place.point, { radius: 6, weight: 2, color: "#fff", fillOpacity: 1,
        fillColor: subject ? "#a04b16" : "#175cd3", interactive: false })
        .bindTooltip(subject ? "地标" : "候选机位", {
          permanent: true, direction: subject ? "top" : "bottom", offset: L.point(0, subject ? -5 : 5),
        }).addTo(layer);
    }
    if (viewpoint) map.fitBounds(L.latLngBounds([landmark.point, viewpoint.point]), {
      padding: [52, 58], maxZoom: 18, animate: false,
    });
    else map.setView(landmark.point, 16, { animate: false });
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !pin) return;
    const marker = L.marker(pin, {
      draggable: !busy, autoPan: true, zIndexOffset: 1000,
      title: "拖动图钉微调位置",
      icon: L.divIcon({ className: "gm-pin", iconSize: [36, 44], iconAnchor: [18, 42] }),
    }).addTo(map);
    marker.on("dragend", () => {
      const pos = marker.getLatLng().wrap();
      placePin([pos.lat, pos.lng]);
    });
    return () => { marker.remove(); };
  }, [pin, busy, placePin]);

  useEffect(() => {
    if (pin && (mode === "upload" || !coordinate || preview || reviewing || shotId)) {
      mapRef.current?.setView(pin, Math.max(14, mapRef.current.getZoom()), { animate: false });
      hasAutoFitRef.current = true;
    }
  }, [mode, pin, coordinate, preview, reviewing, shotId]);

  useEffect(() => {
    const layer = routesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    routes.forEach((route, index) => {
      L.polyline(route.track, { color: routeColor(route, index), weight: 4, opacity: 0.9 })
        .bindTooltip(escapeHtml(route.title), { sticky: true })
        .addTo(layer);
    });
  }, [routes]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || loading || routesLoading || coordinate || hasAutoFitRef.current) return;
    const points = [...visiblePhotos.flatMap((photo) => { const point = photoCoordinate(photo); return point ? [point] : []; }), ...routes.flatMap((route) => route.track)];
    if (points.length) {
      map.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 13 });
      hasAutoFitRef.current = true;
    }
  }, [coordinate, loading, visiblePhotos, routes, routesLoading]);

  const removeMarkerById = useCallback(async (photoId: string) => {
    const selected = photos.find(photo => photo._id === photoId);
    if (!selected || !photoCoordinate(selected)) return;
    if (!window.confirm("移除此照片的地图位置？照片将保留，不在网站地图显示。")) return;
    setBusy(true); setMessage(undefined); setError(undefined);
    try {
      const patch = client.patch(photoId).set({ geo: { visibility: "private" } });
      if (parseLocation(selected.location)) patch.unset(["location"]);
      await patch.commit();
      setPhotos((current) => current.map((photo) => photo._id === photoId ? { ...photo, geo: { visibility: "private" }, ...(parseLocation(photo.location) ? { location: undefined } : {}) } : photo));
      if (selectedPhotoId === photoId) setTarget(undefined);
      setMessage("已删除地图标记，照片仍保留在照片库中。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除地图标记失败，请重试。");
    } finally { setBusy(false); }
  }, [client, photos, selectedPhotoId]);

  const deletePhotoById = useCallback(async (photoId: string) => {
    const selected = photos.find((photo) => photo._id === photoId);
    if (!selected) return;
    setBusy(true); setMessage(undefined); setError(undefined);
    try {
      const sources = await client.fetch<PhotoReferenceSource[]>(photoReferenceSourcesQuery,
        { ids: [photoId, "drafts." + photoId] }, { perspective: "raw" });
      if (sources.length) {
        setError("请先解除照片引用：" + [...new Set(sources.map(referenceSourceLabel))].join("、"));
        return;
      }
      if (!window.confirm(`确定删除照片“${selected.title || selected.sourceFilename || "未命名照片"}”吗？此操作不可撤销。`)) return;
      await client.delete(photoId);
      setPhotos((current) => current.filter((photo) => photo._id !== photoId));
      selectPhotos(bulkSelectedIds.filter(id => id !== photoId));
      setMessage("照片已删除；对应地图标记也已移除。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除照片失败，请重试。");
    } finally { setBusy(false); }
  }, [client, photos, bulkSelectedIds, selectPhotos]);

  useEffect(() => {
    const markers = markersRef.current;
    const map = mapRef.current;
    if (!markers || !map) return;
    markers.clearLayers();
    const located = visiblePhotos.flatMap((photo) => { const point = photoCoordinate(photo); return point ? [{ photo, point }] : []; });
    located.forEach(({ photo, point }) => {
      const marker = L.circleMarker(point, { bubblingMouseEvents: false, radius: photo._id === selectedPhotoId ? 10 : 7, color: "#fff", weight: 2, fillColor: photo._id === selectedPhotoId ? "#2563eb" : "#b42318", fillOpacity: 0.95 });
      marker.bindTooltip(photoTooltip(photo), { direction: "top", sticky: true, opacity: 1, className: "photo-map-thumbnail-tooltip" });
      const popup = L.popup({ maxWidth: 240 }).setContent(photoPopup(photo));
      marker.bindPopup(popup);
      marker.on("popupopen", () => {
        const element = popup.getElement();
        element?.querySelector<HTMLButtonElement>("[data-photo-map-remove]")?.addEventListener("click", () => { void removeMarkerById(photo._id); map.closePopup(); });
        element?.querySelector<HTMLButtonElement>("[data-photo-map-delete]")?.addEventListener("click", () => { void deletePhotoById(photo._id); map.closePopup(); });
      });
      marker.on("click", () => {
        if (busy || mode !== "existing" || reviewing || bulkSelectedIds.length > 1) return;
        selectPhotos([photo._id]);
      });
      marker.addTo(markers);
    });
  }, [deletePhotoById, visiblePhotos, removeMarkerById, selectedPhotoId, mode, busy, bulkSelectedIds.length, selectPhotos, reviewing]);

  const filteredPhotos = useMemo(() => {
    const query = search.trim().toLowerCase();
    const visible = visiblePhotos.filter((photo) => {
      const located = Boolean(photoCoordinate(photo));
      if (photoFilter === "suggested" && matches.get(photo._id)?.status !== "complete") return false;
      if (photoFilter === "located" && !located) return false;
      if (photoFilter === "unlocated" && located) return false;
      return true;
    });
    if (!query) return visible;
    const hits = visible.filter(photo => [photo.title, photo.sourceFilename, photo.album?.title, photo.location, photo.spot, photo.placeTitle]
      .some(value => value?.toLowerCase().includes(query)));
    return hits.length ? hits : visible;
  }, [photoFilter, visiblePhotos, search, matches]);

  const pendingPhotos = visiblePhotos.filter(photo => matches.get(photo._id)?.status === "complete");
  const hiddenSuggestions = includeHidden ? 0 : photos.filter(photo => photo.isHidden && matches.get(photo._id)?.status === "complete").length;
  const locatedPhotoCount = useMemo(() => visiblePhotos.filter((photo) => Boolean(photoCoordinate(photo))).length, [visiblePhotos]);
  const legacyCoordinatePhotos = useMemo(() => visiblePhotos.filter((photo) => !photo.geo && Boolean(parseLocation(photo.location))), [visiblePhotos]);
  const bulkSelectedPhotos = useMemo(() => photos.filter((photo) => bulkSelectedIds.includes(photo._id)), [bulkSelectedIds, photos]);
  const bulkRouteStops = useMemo(() => routes.find((route) => route._id === bulkRouteId)?.stops ?? [], [bulkRouteId, routes]);
  const toggleBulkPhoto = (id: string) => selectPhotos(bulkSelectedIds.includes(id)
    ? bulkSelectedIds.filter(other => other !== id) : [...bulkSelectedIds, id]);
  const clearBulkSelection = () => selectPhotos([]);
  const choosePending = (ids: string[], resetChoice = true) => {
    setReviewSelection(current => chooseReviews(current, matches, ids));
    setTarget(undefined);
    setManual(undefined);
    setIgnorePreview(false);
    if (resetChoice) setChoice("keep");
  };
  const selectShots = (place: PlaceResult, ids: string[]) => {
    if (busy || mode !== "existing" || !ids.length || !ids.every(id => bulkSelectedIds.includes(id))) return;
    const pin = { point: place.point, name: place.title, estimated: true };
    inspect();
    if (reviewing) {
      const focused = active && ids.includes(active.review.photoId) ? active.review.photoId : ids[0];
      setReviewSelection(current => {
        let rows = current;
        for (const { review } of checkedReviews) {
          if (ids.includes(review.photoId)) rows = adjustReview(rows, review, pin);
        }
        // Keep previous manual edits, but do not silently accept unrelated
        // automatic suggestions when previewing a partial visual match.
        const keep = bulkSelectedIds.filter(id => id !== focused && rows.get(id)?.pin);
        return chooseReviews(rows, matches, [...keep, focused]);
      });
    } else if (bulkSelectedIds.length === 1 && review) {
      placePin(pin.point, pin.name, true);
    } else {
      const pins = new Map(shooting?.pins);
      for (const id of ids) pins.set(id, pin);
      setShooting({ focused: ids[0], pins });
      setTarget(undefined);
    }
    setManual(undefined);
    setIgnorePreview(false);
    setMessage(undefined);
    setError(undefined);
    hasAutoFitRef.current = true;
    mapRef.current?.setView(place.point, 17, { animate: false });
  };
  const restoreSuggestion = () => {
    if (active) setReviewSelection(rows => adjustReview(rows, active.review));
    setTarget(undefined);
    setManual(undefined);
    setIgnorePreview(false);
  };
  const ignoreSuggestion = (task: MapSuggestion) => {
    if (reviewing) choosePending(bulkSelectedIds.filter(id => id !== task.photoId));
    else { setTarget(undefined); clearBulkSelection(); }
    void suggestions.dismiss(task);
  };

  const knownPlaces = useMemo(() => {
    const unique = new Map<string, PlaceResult>();
    for (const photo of visiblePhotos) {
      if (photo.geo?.source === "estimated" && photo.geo.visibility !== "approximate") continue;
      const point = reusablePoint(photo);
      if (!point) continue;
      const title = [...new Set([photo.placeTitle, photo.spot, !parseLocation(photo.location) ? photo.location : ""].filter(Boolean))].join(" · ");
      if (title) {
        const key = [title, point[0].toFixed(3), point[1].toFixed(3)].join("/");
        const label = [photo.title || photo.sourceFilename, photo.geo?.visibility === "approximate" ? "近似区域" : ""].filter(Boolean).join(" · ");
        if (!unique.has(key)) unique.set(key, { title, detail: label, point, estimated: photo.geo?.visibility === "approximate" });
      }
    }
    return [...unique.values()];
  }, [visiblePhotos]);

  const applyBulkAlbum = async () => {
    if (!bulkSelectedPhotos.length || busy) return;
    const ids = bulkSelectedPhotos.map((photo) => photo._id);
    const album = albums.find((item) => item._id === bulkAlbumId);
    const failedIds: string[] = [];
    const savedIds = new Set<string>();
    setBusy(true); setMessage(`正在更新相册：0 / ${ids.length}。`); setError(undefined);
    try {
      await updateMapPhotoAlbums(client, ids, bulkAlbumId, ({ saved, failed }) => {
        saved.forEach((id) => savedIds.add(id));
        failedIds.push(...failed);
        setMessage(`正在更新相册：${savedIds.size + failedIds.length} / ${ids.length}，已成功 ${savedIds.size} 张，失败 ${failedIds.length} 张。`);
      });
      if (savedIds.size) setPhotos((current) => current.map((photo) => savedIds.has(photo._id) ? { ...photo, album } : photo));
      if (failedIds.length) {
        setBulkSelectedIds(failedIds);
        setMessage(undefined);
        setError(`相册更新成功 ${savedIds.size} 张，失败 ${failedIds.length} 张。已选中失败照片，点击“应用相册”可重试。`);
      } else {
        setMessage(bulkAlbumId ? `已将 ${savedIds.size} 张照片关联到“${album?.title ?? "所选相册"}”。` : `已清除 ${savedIds.size} 张照片的相册关联。`);
      }
    } finally { setBusy(false); }
  };

  const applyBulkRouteStop = async () => {
    if (!bulkSelectedPhotos.length || !bulkRouteId || !bulkRouteStopKey || busy) return;
    setBusy(true); setMessage(undefined); setError(undefined);
    try {
      const added = await appendRouteStopPhotos(client, bulkRouteId, bulkRouteStopKey, bulkSelectedPhotos.map((photo) => photo._id));
      const selectedRoute = routes.find((routeItem) => routeItem._id === bulkRouteId);
      const selectedStop = selectedRoute?.stops?.find((stop) => stop._key === bulkRouteStopKey);
      const title = `${selectedRoute?.title ?? "所选路线"} · ${selectedStop?.title ?? "所选标注点"}`;
      setMessage(added ? `已将 ${added} 张照片关联到“${title}”。` : `所选照片已全部关联到“${title}”。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "批量关联路线标注点失败，请重试。");
    } finally { setBusy(false); }
  };

  const migrateLegacyCoordinates = async () => {
    if (!legacyCoordinatePhotos.length || busy) return;
    if (!window.confirm(`将 ${legacyCoordinatePhotos.length} 张照片的旧坐标迁移到结构化地图位置吗？原有文字地点会保留。`)) return;
    setBusy(true);
    setMessage(undefined);
    setError(undefined);
    try {
      await Promise.all(legacyCoordinatePhotos.map(async (photo) => {
        const point = parseLocation(photo.location);
        if (!point) return;
        await client.patch(photo._id).set({ geo: { latitude: point[0], longitude: point[1], source: "manual", visibility: "exact" } }).commit();
      }));
      const migratedIds = new Set(legacyCoordinatePhotos.map((photo) => photo._id));
      setPhotos((current) => current.map((photo) => {
        if (!migratedIds.has(photo._id)) return photo;
        const point = parseLocation(photo.location);
        return point ? { ...photo, geo: { latitude: point[0], longitude: point[1], source: "manual", visibility: "exact" } } : photo;
      }));
      setMessage(`已迁移 ${legacyCoordinatePhotos.length} 张照片的旧地图坐标。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "旧坐标迁移失败，请重试。");
    } finally {
      setBusy(false);
    }
  };
  const jumpTo = (point: Coordinate, name?: string, estimated?: boolean) => {
    placePin(point, name, estimated);
    mapRef.current?.setView(point, 15, { animate: false });
  };
  const goToInputCoordinate = () => {
    if (!manual) return;
    const point: Coordinate = [Number(manual[0]), Number(manual[1])];
    if (manual.some(value => !value.trim()) || !validCoordinate(...point)) {
      setTarget(undefined);
      setMessage(undefined);
      setError("请输入有效的纬度和经度，例如 22.3193、114.1694。");
      return;
    }
    jumpTo(point);
  };
  const showWorld = () => {
    hasAutoFitRef.current = true;
    mapRef.current?.setView([20, 0], 2);
  };

  const count = bulkSelectedPhotos.length;
  const located = bulkSelectedPhotos.filter(photo => photoCoordinate(photo)).length;
  const candidates = (count ? bulkSelectedPhotos : filteredPhotos).filter(photo =>
    photo.aiEnabled !== false && !photoCoordinate(photo) && matches.get(photo._id)?.status !== "complete");
  const canSuggest = mode === "existing" && !reviewing && (photoFilter === "unlocated" || (count > 0 && located < count));
  const adjustedCount = checkedReviews.filter(row => row.pin).length;
  const lowConfidence = checkedReviews.filter(row => row.review.suggestion?.confidence === "low" && !row.pin).length;
  const near = proposal && visiblePhotos.find(photo => photo._id === proposal.referenceId);
  const unchanged = selectedPhoto ? displayPrecision(selectedPhoto) : "keep";
  const displayChoice = choice === "keep" ? unchanged : choice;
  const saving = shotId && shooting ? bulkSelectedPhotos.filter(photo => shooting.pins.has(photo._id)) : bulkSelectedPhotos;
  const savingCount = saving.length;
  const replacing = saving.filter(photo => photoCoordinate(photo)).length;
  const willPublish = saving.filter(photo =>
    !photo.isHidden && (choice === "keep" ? displayPrecision(photo) : choice) !== "private").length;
  const precisionOnly = !shotId && !reviewing && !coordinate && located === count && choice !== "keep" && choice !== unchanged;
  const visibilityNotice = willPublish === savingCount
    ? "将在网站地图显示" : willPublish ? `其中 ${willPublish} 张将在网站地图显示` : "不会显示在网站地图";
  const savePositions = async () => {
    if (busy || !savingCount || manual || (!coordinate && !precisionOnly && !shotId)) return;
    const overwrite = coordinate && replacing ? `将替换 ${replacing} 张照片的原位置。` : "";
    const disclose = choice !== "keep" && choice !== "private" && saving.some(photo =>
      !photo.isHidden && (displayPrecision(photo) === "private" || (choice === "exact" && displayPrecision(photo) === "approximate")));
    const action = precisionOnly ? "调整地图精度" : (reviewing || shotId) && savingCount > 1 ? "分别保存各自的位置" : "保存位置";
    const reviewNotice = shotId ? `仅保存已预览的 ${savingCount} 张，未选点的照片不会改变。请核对机位和公开精度。\n` : reviewing && count > 1
      ? `将采用 ${count - adjustedCount} 个建议位置和 ${adjustedCount} 个手动调整的位置。` +
        (lowConfidence ? `其中有 ${lowConfidence} 条低可信度建议。` : "") + "\n"
      : review ? "该位置来自行程推测，请确认选点和公开精度。\n" : "";
    if ((overwrite || disclose || count > 1 || ((review || shotId) && willPublish > 0)) &&
      !window.confirm(`${reviewNotice}为 ${savingCount} 张照片${action}？${overwrite}\n${visibilityNotice}，${displayChoice === "keep" ? "保留各自的地图精度" : precisionLabels[displayChoice]}。`)) return;

    const saved = new Map<string, Geo>();
    const failed: string[] = [];
    let conflicts = 0;
    setBusy(true);
    setMessage(undefined);
    setError(undefined);
    try {
      const update = (batch: PositionBatch) => {
        batch.saved.forEach((geo, id) => saved.set(id, geo));
        failed.push(...batch.failed);
        conflicts += batch.conflicts.length;
        setMessage(`正在保存 ${saved.size + failed.length + conflicts} / ${savingCount} 张照片…`);
      };
      if (reviewing) {
        const byId = new Map(bulkSelectedPhotos.map(photo => [photo._id, photo]));
        await saveMapSuggestions(client, checkedReviews.map(row => ({
          photo: byId.get(row.review.photoId)!, review: row.review, point: reviewPoint(row), estimated: row.pin?.estimated,
        })), choice, update);
        setReviewSelection(current => new Map([...current].filter(([id]) => failed.includes(id))));
      } else if (shotId && shooting) {
        await saveShootingPositions(client, saving, shooting.pins, choice, update);
        const retry = new Map([...shooting.pins].filter(([id]) => failed.includes(id)));
        setShooting(failed.length ? { focused: failed[0], pins: retry } : undefined);
      } else {
        await savePhotoPositions(client, bulkSelectedPhotos, coordinate, choice, update, review, target?.estimated);
      }
      if (review && (saved.size || conflicts)) void suggestions.reload();
      setPhotos(current => current.map(photo => saved.has(photo._id) ? { ...photo, geo: saved.get(photo._id) } : photo));
      if (!reviewing) setBulkSelectedIds(shotId && shooting
        ? bulkSelectedIds.filter(id => !shooting.pins.has(id) || failed.includes(id)) : failed);
      if (failed.length || conflicts) {
        setMessage(undefined);
        setError(`已保存 ${saved.size} 张。` +
          (failed.length ? `${failed.length} 张保存失败，已保留勾选，可重试。` : "") +
          (conflicts ? `${conflicts} 张已被修改或移除，未覆盖。请刷新后核对。` : ""));
      } else {
        setMessage(`已为 ${saved.size} 张照片${action}。${visibilityNotice}。`);
      }
      if (!failed.length) {
        setTarget(undefined);
        setChoice("keep");
      }
    } catch {
      setError("无法核对照片位置，请检查网络后重试。");
    } finally { setBusy(false); }
  };

  const prepareUpload = async (file: File) => {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const [gps, tags] = await Promise.all([
        exifr.gps(file).catch(() => undefined),
        exifr.parse(file, { pick: ["DateTimeOriginal", "CreateDate"], reviveValues: false }).catch(() => undefined),
      ]);
      const date = tags ? captureDate(tags) : undefined;
      const point = validCoordinate(gps?.latitude, gps?.longitude) ? [gps.latitude, gps.longitude] as Coordinate : undefined;
      setUpload({ file, gps: point, id: crypto.randomUUID(), date, capturedLocal: tags && captureLocal(tags, date) });
      // A deliberate click on the map takes precedence over metadata.
      setSource("map");
    } finally { setBusy(false); }
  };
  const uploadAtSelectedLocation = async () => {
    if (!upload || !destination || busy) return;
    setBusy(true); setMessage(undefined); setError(undefined);
    try {
      const { file, id } = upload;
      const asset = await client.assets.upload("image", file, { filename: file.name, contentType: file.type || "image/jpeg" });
      const title = file.name.replace(/\.[^.]+$/, "") || "地图照片";
      const baseSlug = slugFor(title);
      const geo = { latitude: destination[0], longitude: destination[1],
        source: source === "gps" ? "exif" as const : precision === "approximate" || target?.estimated ? "estimated" as const : "manual" as const, visibility: precision };
      const photo = {
        _id: id, _type: "photo" as const, title, slug: { _type: "slug", current: baseSlug },
        image: { _type: "image", asset: { _type: "reference", _ref: asset._id } },
        sourceFilename: file.name, altText: title, geo,
        ...(upload.date ? { date: upload.date } : {}),
        ...(upload.capturedLocal ? { capturedLocal: upload.capturedLocal } : {}),
        isHidden: hidden, aiEnabled: false, importBatch: id,
        isHero: false, isFeatured: false,
        ...(albumId ? { album: { _type: "reference", _ref: albumId } } : {}),
      };
      const [saved] = await writeReadyRecords(client, [{ index: 0, photo, alternateSlug: baseSlug + "-" + id }], false);
      setUpload(undefined);
      setHidden(true);
      setPrecision("exact");
      if (saved.status === "skipped") {
        setMessage("照片已存在，未更改原有位置或公开设置。");
        return;
      }
      setPhotos((current) => [{ _id: saved.id, title, sourceFilename: file.name, imageUrl: asset.url,
        isHidden: hidden, assetId: asset._id, aiEnabled: false, album: albums.find((album) => album._id === albumId), geo }, ...current]);
      setPhotoTotal(count => count + 1);
      setPhotoOffset(count => count + 1);
      setSource("map");
      setTarget(undefined);
      setMessage(hidden ? "照片已入库并隐藏，可在「全部照片」中查看和公开。" :
        "已入库，" + mapPreview(precision, destination[0], destination[1]) + "。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "照片上传失败，请重试。");
    } finally { setBusy(false); }
  };

  return <div className="gallery-import-panel gm-editor">
    <header>
      <h1>照片地图</h1>
      <p>勾选照片，输入地名，AI 会结合画面和地图查找拍摄点。拖动蓝色图钉微调，确认保存后生效。</p>
    </header>
    {error ? <p role="alert" style={{ margin: 0, padding: 10, borderRadius: 6, background: "var(--gi-danger, #fef2f2)", color: "var(--gi-error, #b42318)" }}>{error}</p> : null}
    {message ? <p role="status" style={{ margin: 0, padding: 10, borderRadius: 6, background: "var(--gi-done, #f0fdf4)", color: "var(--gi-success, #166534)" }}>{message}</p> : null}
    {routesError ? <p role="alert" style={{ margin: 0, padding: 10, borderRadius: 6, background: "#fffbeb", color: "#92400e" }}>{routesError}</p> : null}
    <div className="gallery-map-layout">
      <div className="gm-map">
        <MapPlacePicker client={client} nearby={knownPlaces} photos={photos}
          selectedPhotos={mode === "existing" ? bulkSelectedPhotos : undefined}
          onQuery={value => setSearch(count ? "" : value)} selectShots={selectShots} inspect={inspect}
          morePhotos={photoOffset < photoTotal} disabled={busy}
          select={({ point, title, estimated }) => jumpTo(point, title, estimated)} />
        <div ref={mapElementRef} className="gm-canvas" aria-label="拍摄地点地图" inert={busy}/>
        <div className="gm-between">
          <strong>{(reviewing || shotId) && activePhoto ? `当前 · ${activePhoto.title || activePhoto.sourceFilename || "未命名照片"}` :
            gpsActive ? "照片 GPS" : target ? target.name || "已选地图位置" : preview ? "建议位置 · 尚未保存" : pin ? "原拍摄位置" : reviewing ? "请选择待确认照片" : "尚未选点"}</strong>
          {review && <button type="button" className="gm-link" onClick={() => reviewRef.current?.scrollIntoView({ block: "center" })}>返回核对</button>}
          {target?.estimated && !gpsActive && <small>估算位置，请核对图钉</small>}
          {pin && <button type="button" className="gm-link" disabled={busy}
            onClick={() => mapRef.current?.setView(pin, 15)}>回到图钉</button>}
          {reviewing && (target || manual) && <button type="button" disabled={busy} className="gm-link" onClick={restoreSuggestion}>还原建议</button>}
          {!reviewing && (target || preview) && !gpsActive && <button type="button" disabled={busy} className="gm-link"
            onClick={() => { setShooting(undefined); setTarget(undefined); setIgnorePreview(true); setManual(undefined); }}>取消选点</button>}
          <button type="button" disabled={busy} className="gm-link" onClick={showWorld}>显示全球地图</button>
        </div>
        <details className="gm-manual">
          <summary>手动输入经纬度{pin ? " · " + formatLocation(pin) : ""}</summary>
          <div className="gm-inline">
            {["纬度", "经度"].map((label, i) => (
              <input key={label} value={manual?.[i] ?? pin?.[i].toFixed(6) ?? ""} disabled={busy || (reviewing && !active)}
                onChange={event => {
                  const fields: [string, string] = manual ? [...manual] :
                    [pin?.[0].toFixed(6) ?? "", pin?.[1].toFixed(6) ?? ""];
                  fields[i] = event.currentTarget.value;
                  setSource("map");
                  setManual(fields);
                  setTarget(undefined);
                }} placeholder={label} aria-label={label} />
            ))}
            <button type="button" onClick={goToInputCoordinate} disabled={busy || !manual}>定位</button>
          </div>
        </details>
        {routes.length ? <nav aria-label="地图路线" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {routes.map((route, index) => <button key={route._id} type="button" onClick={() => mapRef.current?.fitBounds(L.latLngBounds(route.track), { padding: [32, 32], maxZoom: 15 })} style={{ display: "flex", alignItems: "center", gap: 7, minHeight: 32, padding: "0 10px", border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 5, background: "var(--gi-paper, #fff)", color: "var(--gi-text, #334155)", cursor: "pointer", fontSize: 12 }}><span aria-hidden="true" style={{ width: 18, height: 4, borderRadius: 2, background: routeColor(route, index) }} />{route.title}</button>)}
        </nav> : null}
        <small>已定位 {locatedPhotoCount} / {visiblePhotos.length} 张 · {routesLoading ? "正在读取路线…" : `${routes.length} 条路线`}</small>
      </div>
      <aside className="gm-aside">
        <div className="gm-modes">
          {(["existing", "upload"] as const).map(value => <button key={value} type="button"
            aria-pressed={mode === value} disabled={busy} onClick={() => {
              if (mode !== value && (manualTarget?.review || photoFilter === "suggested")) {
                setTarget(undefined);
                setManual(undefined);
              }
              if (mode !== value) setShooting(undefined);
              setMode(value);
            }}>
            {value === "existing" ? "已有照片" : "上传新照片"}
          </button>)}
        </div>
        {mode === "upload" ? <section className="gm-upload">
          <select aria-label="上传相册" value={albumId} onChange={(event) => setAlbumId(event.currentTarget.value)} disabled={busy} style={{ boxSizing: "border-box", width: "100%", minHeight: 38, marginBottom: 8, padding: "0 8px", border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 5, background: "var(--gi-paper, #fff)" }}><option value="">不指定相册</option>{albums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}</select>
          <fieldset className="gallery-import-settings" disabled={busy}>
            <legend>入库与位置</legend>
            <MapPrecision value={precision} change={setPrecision} />
            <label><input type="checkbox" checked={!hidden} onChange={(e) => setHidden(!e.target.checked)} />允许网站展示</label>
            <button type="button" onClick={() => fileInputRef.current?.click()} disabled={busy}
              style={{ minHeight: 44 }}>{upload ? "重新选择照片" : "选择照片"}</button>
            <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={(event) => {
              const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void prepareUpload(file);
            }} />
            {upload && <>
              <strong style={{overflowWrap:"anywhere"}}>{upload.file.name}</strong>
              {upload.gps && <label>位置来源
                <select value={source} onChange={(event) => setSource(event.target.value === "gps" ? "gps" : "map")}>
                  <option value="map">地图选点</option>
                  <option value="gps">照片 GPS · {formatLocation(upload.gps)}</option>
                </select>
              </label>}
              <small>{destination ? "公开后 · " + mapPreview(precision, ...destination) : "请先选择位置。"}</small>
              <button type="button" disabled={!destination || busy} style={{ minHeight: 44 }}
                onClick={() => void uploadAtSelectedLocation()}>{busy ? "处理中…" : "确认上传到此位置"}</button>
              <button type="button" onClick={() => { setUpload(undefined); setSource("map"); }}>取消选择</button>
            </>}
            <small>仅控制网站展示，Sanity 会保留原图和位置。本入口不启用 AI。</small>
          </fieldset>
        </section> : <>
          {search && <div className="gm-between">
            <small>正在匹配照片和相册，未匹配时显示全部</small>
            <button type="button" className="gm-link" onClick={() => setSearch("")}>显示全部</button>
          </div>}
          <div className="gm-filter" aria-label="照片定位筛选">
            {([["all", "全部", visiblePhotos.length], ["unlocated", "未定位", visiblePhotos.length - locatedPhotoCount],
              ["located", "已定位", locatedPhotoCount], ["suggested", "待确认", pendingPhotos.length]] as const).map(([value, label, total]) =>
              <button type="button" key={value} aria-pressed={photoFilter === value} disabled={busy}
                onClick={() => {
                  if (value === photoFilter) return;
                  if (value === "suggested") {
                    setTarget(undefined);
                    setSearch("");
                  }
                  clearBulkSelection();
                  setPhotoFilter(value);
                }}>{label} {total}</button>)}
          </div>
          <div className="gm-between">
            <label><input type="checkbox" checked={includeHidden} disabled={busy} onChange={event => {
              setIncludeHidden(event.target.checked);
              clearBulkSelection();
            }} />包含隐藏照片</label>
            {reviewing && filteredPhotos.length > count && <button type="button" className="gm-link" disabled={busy}
              onClick={() => choosePending([
                ...filteredPhotos.map(photo => photo._id).filter(id => !bulkSelectedIds.includes(id)).reverse(), ...bulkSelectedIds,
              ])}>全选当前 {filteredPhotos.length} 张</button>}
            {count ? <button type="button" className="gm-link" onClick={clearBulkSelection} disabled={busy}>清除选择</button>
              : !reviewing && <small>勾选可批量定位</small>}
          </div>
          {hiddenSuggestions > 0 && <button type="button" className="gm-link" disabled={busy}
            onClick={() => { setIncludeHidden(true); setPhotoFilter("suggested"); setSearch(""); setTarget(undefined); clearBulkSelection(); }}>
            查看另 {hiddenSuggestions} 张待确认的隐藏照片
          </button>}
          {(canSuggest || photoFilter === "suggested" || suggestions.progress || suggestions.warning) &&
            <div className="gm-ai-actions">
              {suggestions.progress ? <>
                <span role="status">{suggestions.progress}</span>
                <button type="button" className="gm-link" onClick={suggestions.stop}>停止</button>
              </> : <>
                {canSuggest && candidates.length > 0 && <button type="button" disabled={busy}
                  onClick={() => void suggestions.generate(candidates.map(photo => photo._id), count > 0)}>
                  为{count ? "所选" : "列表中"} {candidates.length} 张生成定位建议
                </button>}
                <button type="button" disabled={busy} className="gm-link" onClick={() => void suggestions.reload()}>刷新建议</button>
              </>}
              {canSuggest && !count && <small>根据拍摄时间和画面匹配已定位照片。生成一条即可在「待确认」核对一条。已关闭 AI 的照片会跳过。</small>}
              {reviewing && <small>勾选多张，分别保存各自的位置。点击照片可切换预览，拖动图钉只调整当前照片。</small>}
              {selectedPhoto?.aiEnabled === false && <small>这张照片已关闭 AI，可在照片编辑页开启。</small>}
              {suggestions.warning && <small role="alert">{suggestions.warning}</small>}
              {suggestions.note && <small role="status">{suggestions.note}</small>}
              {job && ["error", "unavailable"].includes(job.status) && <small>{job.reason}</small>}
            </div>}
          <div className="gm-list">
            {filteredPhotos.map(photo => {
              const name = photo.title || photo.sourceFilename || "未命名照片";
              const checked = bulkSelectedIds.includes(photo._id);
              const task = matches.get(photo._id);
              const status = task?.status;
              const focused = (active?.review.photoId ?? shotId) === photo._id;
              const toggle = () => {
                if (!reviewing) return toggleBulkPhoto(photo._id);
                choosePending(checked ? bulkSelectedIds.filter(id => id !== photo._id) : [...bulkSelectedIds, photo._id]);
              };
              const focus = () => {
                if (shotId && checked) {
                  setManual(undefined);
                  setShooting(current => current && { ...current, focused: photo._id });
                  return;
                }
                if (!reviewing || !checked) return toggle();
                if (!focused) choosePending([...bulkSelectedIds.filter(id => id !== photo._id), photo._id], false);
              };
              return <div key={photo._id} className="gm-row" data-selected={checked} data-focused={focused}>
                <input type="checkbox" disabled={busy} checked={checked}
                  onChange={toggle} aria-label={`选择${name}`}/>
                <button type="button" disabled={busy} aria-pressed={reviewing || shotId ? focused : checked}
                  onClick={focus}>
                  {photo.imageUrl && <img src={`${photo.imageUrl}?w=120&q=70&auto=format`} loading="lazy" width={48} height={40} alt="" />}
                  <span>
                    <strong>{focused && "当前 · "}{name}</strong>
                    <small>{photo.isHidden ? "隐藏 · " : ""}{shotId && shooting?.pins.has(photo._id) ? "已选点 · 尚未保存" : photoCoordinate(photo) ? precisionLabels[displayPrecision(photo)] :
                      reviewing && task?.suggestion ? (checked && reviewSelection.get(photo._id)?.pin
                        ? "已微调" : "可信度 " + confidenceLabels[task.suggestion.confidence]) + " · " +
                        precisionLabels[checked && choice !== "keep" ? choice : displayPrecision(photo)] :
                      status === "complete" ? "待确认" : status === "unavailable" ? "线索不足" : status === "error" ? "可重试" : "未定位"}</small>
                  </span>
                </button>
              </div>;
            })}
            {!filteredPhotos.length && !loading && <p>{reviewing && suggestions.progress
              ? "仍在生成建议，完成后会自动出现在这里。" : "没有符合条件的照片。"}</p>}
          </div>
          {photoOffset < photoTotal ? <button type="button" onClick={() => void loadMorePhotos()} disabled={loadingMore} style={{ minHeight: 36, marginTop: 8, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 5, background: "var(--gi-paper, #fff)", color: "var(--gi-muted, #475569)", cursor: loadingMore ? "wait" : "pointer", fontSize: 12 }}>{loadingMore ? "正在加载更多…" : `加载更多照片（剩余 ${photoTotal - photoOffset}）`}</button> : null}
          <div className="gm-save">
            <strong>{count ? `已选 ${count} 张` + (selectedPhoto ? " · " + (selectedPhoto.title || selectedPhoto.sourceFilename || "未命名照片") : "") : "请选择照片"}</strong>
            {shotId && <small>已为 {savingCount} / {count} 张选点。点击照片切换，拖动图钉仅调整当前照片。未选点的照片会保留原状。</small>}
            {reviewing && count > 1 && <small>{adjustedCount ? `已微调 ${adjustedCount} 张，其余采用各自的建议位置。` : "每张照片都将使用自己的建议位置。"}
              {lowConfidence > 0 && `其中 ${lowConfidence} 张可信度较低，建议重点核对。`}</small>}
            {review && activePhoto && proposal && <section ref={reviewRef} className="gm-review">
              <div className="gm-between"><strong>{preview ? "建议位置" : target ? "已调整选点" : "位置建议"}</strong>
                <small>可信度 · {confidenceLabels[proposal.confidence]}</small></div>
              <small>{proposal.capturedAt?.replace("T", " ")} · {review.reason}</small>
              <div className="gm-reference">
                <ReviewPhoto key={activePhoto._id} photo={activePhoto} label="当前" />
                {near && <ReviewPhoto key={near._id} photo={near} label="参考" />}
              </div>
              <small>可拖动图钉微调。保存前网站不会显示此建议。</small>
              <div className="gm-between">
                <button type="button" className="gm-link" onClick={() => mapElementRef.current?.scrollIntoView({ block: "center" })}>到地图微调</button>
                {!preview && <button type="button" className="gm-link" disabled={busy} onClick={restoreSuggestion}>还原建议</button>}
                <button type="button" className="gm-link" disabled={busy} onClick={() => ignoreSuggestion(review)}>
                  {count > 1 ? "忽略当前建议" : "忽略建议"}</button>
              </div>
            </section>}
            {target && <small>拍摄地点 · {target.name || "地图选点"}</small>}
            <label>网站地图精度
              <select aria-label="网站地图精度" disabled={!count || busy} value={displayChoice}
                onChange={event => setChoice(event.currentTarget.value as PrecisionChoice)}>
                {!selectedPhoto && <option value="keep">保留各自设置</option>}
                <option value="approximate">近似区域 · 两位小数</option>
                <option value="exact">精确位置</option>
                <option value="private">不在地图显示</option>
              </select>
            </label>
            {!!count && <small>{visibilityNotice}。{displayChoice === "approximate" ? "网站只显示大致位置，CMS 保留选点。" : ""}
              {bulkSelectedPhotos.some(photo => photo.isHidden) && "隐藏照片仍保持隐藏。"}</small>}
            {!coordinate && !precisionOnly && !!count && <small>请先搜索地点、点击地图或拖动图钉。</small>}
            {!!coordinate && replacing > 0 && <small>保存会替换 {replacing} 张照片的原位置。</small>}
            <button type="button" className="gm-primary" disabled={!savingCount || busy || !!manual || (!coordinate && !precisionOnly && !shotId)}
              onClick={() => void savePositions()}>{busy ? "处理中…" : precisionOnly ? "仅保存地图精度" :
                shotId ? `确认并保存已选点的 ${savingCount} 张` : reviewing && count > 1 ? `确认并保存 ${count} 张各自的位置` :
                count > 1 ? `为 ${count} 张照片保存同一位置` : review ? "确认并保存位置" : "保存照片位置"}</button>
          </div>
          {count > 0 && !reviewing && <details className="gm-more">
            <summary>相册、路线{selectedPhoto ? "与照片管理" : ""}</summary>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 6, marginBottom: 6 }}>
              <select value={bulkAlbumId} onChange={(event) => setBulkAlbumId(event.currentTarget.value)} disabled={busy} aria-label="批量关联相册" style={{ minHeight: 32, minWidth: 0, padding: "0 7px", border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 4, background: "var(--gi-paper, #fff)", fontSize: 11 }}><option value="">不指定相册（清除关联）</option>{albums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}</select>
              <button type="button" onClick={() => void applyBulkAlbum()} disabled={busy} style={{ minHeight: 32, padding: "0 8px", border: "1px solid #2563eb", borderRadius: 4, background: "var(--gi-paper, #fff)", color: "var(--gi-link, #1d4ed8)", cursor: busy ? "wait" : "pointer", fontSize: 11 }}>应用相册</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 6, marginBottom: 6 }}>
              <select value={bulkRouteId} onChange={(event) => { setBulkRouteId(event.currentTarget.value); setBulkRouteStopKey(""); }} disabled={busy} aria-label="批量关联路线" style={{ minHeight: 32, minWidth: 0, padding: "0 7px", border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 4, background: "var(--gi-paper, #fff)", fontSize: 11 }}><option value="">选择路线</option>{routes.map((route) => <option key={route._id} value={route._id}>{route.title}</option>)}</select>
              <select value={bulkRouteStopKey} onChange={(event) => setBulkRouteStopKey(event.currentTarget.value)} disabled={busy || !bulkRouteId} aria-label="批量关联路线标注点" style={{ minHeight: 32, minWidth: 0, padding: "0 7px", border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 4, background: "var(--gi-paper, #fff)", fontSize: 11 }}><option value="">选择标注点</option>{bulkRouteStops.map((stop) => <option key={stop._key} value={stop._key}>{stop.title || "未命名标注点"}</option>)}</select>
              <button type="button" onClick={() => void applyBulkRouteStop()} disabled={busy || !bulkRouteId || !bulkRouteStopKey} style={{ minHeight: 32, padding: "0 8px", border: "1px solid #2563eb", borderRadius: 4, background: "var(--gi-paper, #fff)", color: "var(--gi-link, #1d4ed8)", cursor: busy || !bulkRouteId || !bulkRouteStopKey ? "not-allowed" : "pointer", fontSize: 11 }}>应用路线</button>
            </div>
            {!!selectedPhoto && <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
            <button type="button" onClick={() => void removeMarkerById(selectedPhotoId)} disabled={!original || busy}>删除地图标记</button>
            <button type="button" onClick={() => void deletePhotoById(selectedPhotoId)} disabled={!selectedPhotoId || busy} style={{ minHeight: 36, border: "1px solid #fecaca", borderRadius: 5, background: "var(--gi-danger, #fff1f2)", color: "var(--gi-error, #b42318)", cursor: !selectedPhotoId || busy ? "not-allowed" : "pointer", fontSize: 12 }}>删除照片</button>
          </div>
            </>}
          </details>}
          {legacyCoordinatePhotos.length > 0 && <button type="button" className="gm-link"
            onClick={() => void migrateLegacyCoordinates()} disabled={busy}>迁移旧坐标 {legacyCoordinatePhotos.length}</button>}
        </>}
      </aside>
    </div>
    {loading ? <p style={{ color: "var(--gi-muted, #64748b)" }}>正在读取照片位置…</p> : null}
  </div>;
}
