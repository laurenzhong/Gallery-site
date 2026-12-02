import { useEffect, useMemo, useRef, useState } from "react";
import exifr from "exifr";
import { useClient } from "sanity";
import { usePaneRouter } from "sanity/structure";
import { FolderAlbumPreview } from "./FolderAlbumPreview";
import { folderIssue, loadAlbums, newFolderAlbum, type FolderPlan, type ImportAlbum } from "./folderAlbums";
import { droppedPhotos, selectedFolder, type ImportSelection } from "./photoFolderSelection";

type Place = { _id: string; title: string };
type ExifData = { date?: string; location?: string; latitude?: number; longitude?: number; camera?: string; lens?: string; aperture?: string; shutter?: string; iso?: number; focalLength?: string; description?: string };
type ImportStatus = "pending" | "uploading" | "imported" | "processing" | "complete" | "skipped" | "error" | "deleting";
type ImportItem = { folder?: FolderPlan; id: string; file: File; title: string; slug: string; previewUrl: string; exif: ExifData; dimensions?: { width: number; height: number }; manualLocation?: string; status: ImportStatus; documentId?: string; error?: string };
type RestoredTask = { id: string; title: string; sourceFilename?: string; status: "queued" | "processing" | "error" | "approved"; error?: string; imageUrl?: string; altText?: string };
type StoredImportItem = Omit<ImportItem, "previewUrl">;
type AssetUploadResult = { _id: string; url?: string; metadata?: { dimensions?: { width?: number; height?: number } } };
type ImportProgress = { total: number; processed: number; imported: number; skipped: number; failed: number; currentPercent: number; current?: string; saving?: boolean; phase: "preparing" | "uploading" | "processing" | "complete" };
type StoredImportSession = ImportProgress & { itemIds: string[]; startedAt: string; active: boolean; placeTitle?: string; spot?: string; albumId?: string; generateStory?: boolean; storyPrompt?: string };

const clientApiVersion = "2025-02-19";
const importTaskStorageKey = "sanity-photo-import-task-ids";
const importSessionStorageKey = "sanity-photo-import-session";
const importDraftDbName = "sanity-photo-import-drafts";
const importDraftStoreName = "items";
let activeImportRun = false;
const basename = (filename: string) => filename.replace(/\.[^.]+$/, "");
function hashString(value: string) { let hash = 0; for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0; return (hash >>> 0).toString(36); }
function makeSlug(value: string) { const ascii = value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase(); return (ascii || `photo-${hashString(value)}`).slice(0, 88); }
function toStringValue(value: unknown) { return typeof value === "string" || typeof value === "number" ? String(value) : undefined; }
function formatDate(value: unknown) { if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10); if (typeof value !== "string") return undefined; const normalized = value.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3"); const date = new Date(normalized.replace(" ", "T")); return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10); }
function coordinateValue(value: unknown, reference: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const direction = String(reference ?? "").toUpperCase();
    return direction === "S" || direction === "W" ? -Math.abs(value) : value;
  }
  if (Array.isArray(value) && value.length >= 3) {
    const degrees = Number(value[0]);
    const minutes = Number(value[1]);
    const seconds = Number(value[2]);
    if (![degrees, minutes, seconds].every(Number.isFinite)) return undefined;
    const decimal = Math.abs(degrees) + minutes / 60 + seconds / 3600;
    const direction = String(reference ?? "").toUpperCase();
    return direction === "S" || direction === "W" ? -decimal : decimal;
  }
  return undefined;
}
function formatLocation(tags: Record<string, unknown>) {
  const latitude = coordinateValue(tags.latitude ?? tags.GPSLatitude, tags.latitudeRef ?? tags.GPSLatitudeRef);
  const longitude = coordinateValue(tags.longitude ?? tags.GPSLongitude, tags.longitudeRef ?? tags.GPSLongitudeRef);
  return latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
    : undefined;
}
function normalizeLocation(value: string | undefined) {
  const match = value?.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return undefined;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (!Number.isFinite(first) || !Number.isFinite(second)) return undefined;
  const latitude = Math.abs(first) <= 90 && Math.abs(second) <= 180 ? first : Math.abs(second) <= 90 && Math.abs(first) <= 180 ? second : undefined;
  const longitude = latitude === first ? second : first;
  return latitude != null && Math.abs(longitude) <= 180 ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}` : undefined;
}
function formatExif(tags: Record<string, unknown> | undefined): ExifData {
  if (!tags) return {};
  const make = toStringValue(tags.Make); const model = toStringValue(tags.Model); const lens = toStringValue(tags.LensModel ?? tags.Lens); const fNumber = tags.FNumber ?? tags.ApertureValue; const exposure = tags.ExposureTime ?? tags.ExposureTimeOriginal; const isoValue = Number(tags.ISO ?? tags.ISOSpeedRatings); const focal = toStringValue(tags.FocalLength);
  const latitude = coordinateValue(tags.latitude ?? tags.GPSLatitude, tags.latitudeRef ?? tags.GPSLatitudeRef);
  const longitude = coordinateValue(tags.longitude ?? tags.GPSLongitude, tags.longitudeRef ?? tags.GPSLongitudeRef);
  const validGps = latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  return { date: formatDate(tags.DateTimeOriginal ?? tags.CreateDate ?? tags.ModifyDate), location: formatLocation(tags), ...(validGps ? { latitude, longitude } : {}), camera: [make, model].filter(Boolean).join(" ") || undefined, lens, aperture: fNumber == null ? undefined : `f/${Number(fNumber).toFixed(1)}`, shutter: exposure == null ? undefined : `${exposure}s`, iso: Number.isFinite(isoValue) ? isoValue : undefined, focalLength: focal ? `${focal}mm` : undefined, description: toStringValue(tags.ImageDescription ?? tags.Title) };
}
async function readImageDimensions(file: File) {
  try {
    const bitmap = await createImageBitmap(file);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dimensions;
  } catch {
    return undefined;
  }
}
function orientationLabel(dimensions: ImportItem["dimensions"]) {
  if (!dimensions?.width || !dimensions.height) return "比例未知";
  if (dimensions.width === dimensions.height) return "方形";
  return dimensions.width > dimensions.height ? "横拍" : "竖拍";
}
async function readExif(file: File) {
  try {
    const [parsed, gps] = await Promise.all([
      exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, mergeOutput: true }),
      exifr.gps(file).catch(() => undefined),
    ]);
    const tags = { ...((parsed ?? {}) as Record<string, unknown>), ...((gps ?? {}) as Record<string, unknown>) };
    return formatExif(tags);
  } catch {
    return {};
  }
}
function uploadImage(client: ReturnType<typeof useClient>, file: File, onProgress: (percent: number) => void, signal: AbortSignal) {
  return new Promise<AssetUploadResult>((resolve, reject) => {
    let subscription: { unsubscribe(): void } | undefined;
    let lastLoaded = -1;
    function stop() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    function abort() {
      stop();
      subscription?.unsubscribe();
      reject(new Error("已停止本次上传。"));
    }
    const idleTimeout = () => window.setTimeout(() => {
      stop();
      subscription?.unsubscribe();
      reject(new Error("连续两分钟未收到传输进度或服务器确认，可在本批结束后重试。"));
    }, 120_000);
    let timer = idleTimeout();
    signal.addEventListener("abort", abort, { once: true });
    try {
      subscription = client.observable.assets.upload("image", file, {
        filename: file.name, ...(file.type ? { contentType: file.type } : {}),
      }).subscribe({
        next(event) {
          if (event.type === "response") {
            stop();
            if (event.body?.document?._id) resolve(event.body.document);
            else reject(new Error("未收到图片资源 ID，请重试。"));
          } else if (event.type === "progress" && event.stage === "upload") {
            const loaded = event.loaded ?? (event.percent >= 0 ? file.size * event.percent / 100 : 0);
            if (loaded > lastLoaded) {
              lastLoaded = loaded;
              window.clearTimeout(timer);
              timer = idleTimeout();
            }
            const percent = event.percent >= 0 ? event.percent : loaded / (event.total || file.size) * 100;
            if (Number.isFinite(percent)) onProgress(Math.max(0, Math.min(100, percent)));
          }
        },
        error(reason) { stop(); reject(reason); },
        complete() {
          stop();
          reject(new Error("上传连接已结束，未收到图片资源确认，请重试。"));
        },
      });
    } catch (reason) { stop(); reject(reason); }
  });
}

type ActiveTransfer = { name: string; index: number; percent: number; stage: "upload" | "ready" | "save" };
type PreparedUpload =
  | { index: number; status: "uploaded"; asset: AssetUploadResult }
  | { index: number; status: "skipped" }
  | { index: number; status: "error"; error: unknown };

// Limit original-image transfers to two. Save whichever asset is ready first.
// Keeping the writes in one consumer preserves album creation and duplicate checks.
async function* readyUploads(count: number, prepare: (index: number, signal: AbortSignal) => Promise<PreparedUpload>) {
  const controller = new AbortController();
  const pending = new Map<number, Promise<PreparedUpload>>();
  let next = 0;
  try {
    while (next < count || pending.size) {
      while (next < count && pending.size < 2) {
        const index = next++;
        pending.set(index, prepare(index, controller.signal).catch((error) => ({ index, status: "error", error })));
      }
      const result = await Promise.race(pending.values());
      pending.delete(result.index);
      yield result;
    }
  } finally { controller.abort(); }
}

function ImportProgressPanel({ progress, transfers }: { progress: ImportProgress; transfers: ActiveTransfer[] }) {
  const { total, processed, phase } = progress;
  return <section aria-label="照片导入进度" style={{ border: "1px solid #bfdbfe", borderRadius: 10, padding: 16, marginBottom: 16, background: "#eff6ff" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      <strong>{phase === "complete" ? "照片导入结束" : "整批导入进度"}</strong>
      <span>已处理 {processed} / {total}</span>
    </div>
    <progress aria-label="整批导入进度" value={processed} max={total || 1}
      aria-valuetext={`已处理 ${processed} / ${total} 张`} style={{ width: "100%", accentColor: "#2563eb" }} />
    {phase === "preparing" && <div>正在准备导入…</div>}
    {phase === "processing" && <div>照片已入库，AI 正在后台处理。</div>}
    {transfers.map((file) => <div key={file.index}>
      第 {file.index} / {total} 张 · {file.name} · {file.stage === "save" ? "正在保存照片记录" :
        file.stage === "ready" ? "原图已确认，等候入库" : file.percent >= 100 ? "文件已发送，等待服务器确认" :
          `正在上传 ${Math.floor(file.percent)}%`}
    </div>)}
    <div role="status" style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 8, fontSize: 13 }}>
      <span>成功 {progress.imported}</span><span>跳过 {progress.skipped}</span>
      {progress.failed > 0 && <span style={{ color: "#b91c1c" }}>失败 {progress.failed}</span>}
    </div>
  </section>;
}
function statusLabel(status: ImportStatus) { if (status === "uploading") return "正在上传"; if (status === "processing") return "AI 处理中"; if (status === "deleting") return "正在删除"; if (status === "imported") return "已上传，等待 AI"; if (status === "complete") return "已完成"; if (status === "skipped") return "已跳过（重复照片）"; if (status === "error") return "导入失败"; return "待导入"; }
function formatImportError(reason: unknown) { if (reason instanceof Error && reason.message) return reason.message; if (reason && typeof reason === "object") { const candidate = reason as { message?: unknown; response?: { body?: { error?: { description?: unknown } } } }; const apiMessage = candidate.response?.body?.error?.description; if (typeof apiMessage === "string" && apiMessage) return apiMessage; if (typeof candidate.message === "string" && candidate.message) return candidate.message; } return "请检查登录状态、图片格式和网络连接后重试。"; }
function readImportTaskIds() { if (typeof window === "undefined") return []; try { const value = JSON.parse(window.localStorage.getItem(importTaskStorageKey) || "[]"); return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(-50) : []; } catch { return []; } }
function rememberImportTask(id: string) { if (typeof window === "undefined") return; const ids = [...readImportTaskIds().filter((item) => item !== id), id].slice(-50); try { window.localStorage.setItem(importTaskStorageKey, JSON.stringify(ids)); } catch { /* The photo is saved in Sanity. */ } }
function forgetImportTask(id: string) { if (typeof window === "undefined") return; window.localStorage.setItem(importTaskStorageKey, JSON.stringify(readImportTaskIds().filter((item) => item !== id))); }
function readImportSession(): StoredImportSession | null {
  if (typeof window === "undefined") return null;
  try {
    const value = JSON.parse(window.localStorage.getItem(importSessionStorageKey) || "null") as Partial<StoredImportSession> | null;
    if (!value || !Array.isArray(value.itemIds) || typeof value.total !== "number" || typeof value.phase !== "string") return null;
    return { total: value.total, processed: Number(value.processed) || 0, imported: Number(value.imported) || 0, skipped: Number(value.skipped) || 0, failed: Number(value.failed) || 0, currentPercent: Number(value.currentPercent) || 0, current: typeof value.current === "string" ? value.current : undefined, phase: value.phase as ImportProgress["phase"], itemIds: value.itemIds.filter((item): item is string => typeof item === "string"), startedAt: typeof value.startedAt === "string" ? value.startedAt : new Date().toISOString(), active: value.active !== false, placeTitle: typeof value.placeTitle === "string" ? value.placeTitle : undefined, spot: typeof value.spot === "string" ? value.spot : undefined, albumId: typeof value.albumId === "string" ? value.albumId : undefined, generateStory: value.generateStory === true, storyPrompt: typeof value.storyPrompt === "string" ? value.storyPrompt : undefined };
  } catch { return null; }
}
function writeImportSession(progress: ImportProgress, itemIds: string[], active = true, metadata?: Pick<StoredImportSession, "placeTitle" | "spot" | "albumId" | "generateStory" | "storyPrompt">) {
  if (typeof window === "undefined") return;
  const previous = readImportSession();
  const session: StoredImportSession = { ...progress, itemIds, startedAt: previous?.startedAt || new Date().toISOString(), active, placeTitle: metadata?.placeTitle ?? previous?.placeTitle, spot: metadata?.spot ?? previous?.spot, albumId: metadata?.albumId ?? previous?.albumId, generateStory: metadata?.generateStory ?? previous?.generateStory, storyPrompt: metadata?.storyPrompt ?? previous?.storyPrompt };
  try { window.localStorage.setItem(importSessionStorageKey, JSON.stringify(session)); } catch { /* Import can continue without a local session. */ }
}
function openImportDraftDb() { return new Promise<IDBDatabase>((resolve, reject) => { if (typeof window === "undefined" || !window.indexedDB) { reject(new Error("IndexedDB unavailable")); return; } const request = window.indexedDB.open(importDraftDbName, 1); request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(importDraftStoreName)) request.result.createObjectStore(importDraftStoreName, { keyPath: "id" }); }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error("IndexedDB open failed")); }); }
async function loadImportDraft() { const db = await openImportDraftDb(); return new Promise<StoredImportItem[]>((resolve, reject) => { const request = db.transaction(importDraftStoreName, "readonly").objectStore(importDraftStoreName).getAll(); request.onsuccess = () => { db.close(); resolve(request.result as StoredImportItem[]); }; request.onerror = () => { db.close(); reject(request.error || new Error("IndexedDB read failed")); }; }); }
async function saveImportDraft(items: ImportItem[]) { const db = await openImportDraftDb(); return new Promise<void>((resolve, reject) => { const transaction = db.transaction(importDraftStoreName, "readwrite"); const store = transaction.objectStore(importDraftStoreName); store.clear(); items.forEach((item) => store.put(item)); transaction.oncomplete = () => { db.close(); resolve(); }; transaction.onerror = () => { db.close(); reject(transaction.error || new Error("IndexedDB write failed")); }; }); }

export function PhotoImportDashboard() {
  const client = useClient({ apiVersion: clientApiVersion }); const inputRef = useRef<HTMLInputElement>(null); const itemsRef = useRef<ImportItem[]>([]); const importPhotosRef = useRef<((resume?: StoredImportSession) => Promise<void>) | null>(null); const draftHydratedRef = useRef(false); const sessionResumedRef = useRef(false);
  const [places, setPlaces] = useState<Place[]>([]); const [albums, setAlbums] = useState<ImportAlbum[]>([]); const [placeTitle, setPlaceTitle] = useState(""); const [albumId, setAlbumId] = useState(""); const [spot, setSpot] = useState(""); const [generateStory, setGenerateStory] = useState(false); const [storyPrompt, setStoryPrompt] = useState(""); const [items, setItems] = useState<ImportItem[]>([]); const [restoredTasks, setRestoredTasks] = useState<RestoredTask[]>([]);
  const { replaceCurrent } = usePaneRouter();
  const [draftReady, setDraftReady] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const reading = useRef(false);
  const [transfers, setTransfers] = useState<ActiveTransfer[]>([]);
  const [isReading, setIsReading] = useState(false);
  const [resultAlbum, setResultAlbum] = useState<string>();
  const [albumLoadFailed, setAlbumLoadFailed] = useState(false);
  const uploadedTaskIds = useRef(new Set<string>());
  const [retryingTaskId, setRetryingTaskId] = useState<string>(); const [isDragging, setIsDragging] = useState(false); const [isLoadingPlaces, setIsLoadingPlaces] = useState(true); const [isLoadingAlbums, setIsLoadingAlbums] = useState(true); const [isImporting, setIsImporting] = useState(false); const [importProgress, setImportProgress] = useState<ImportProgress | null>(null); const [message, setMessage] = useState<string>(); const [error, setError] = useState<string>();

  useEffect(() => { let active = true; client.fetch<Place[]>(`*[_type == "place" && isVisible != false] | order(sortOrder asc, title asc) { _id, title }`).then((result) => { if (active) setPlaces(result); }).catch(() => { if (active) setError("无法读取地点列表，请刷新后重试。"); }).finally(() => { if (active) setIsLoadingPlaces(false); }); return () => { active = false; }; }, [client]);
  useEffect(() => { let active = true; loadAlbums(client).then((result) => {
    if (active) { setAlbums(result); setAlbumLoadFailed(false); }
  }).catch(() => { if (active) { setAlbumLoadFailed(true); setError("无法读取相册列表，请刷新后重试。"); } })
    .finally(() => { if (active) setIsLoadingAlbums(false); }); return () => { active = false; }; }, [client]);
  useEffect(() => { let active = true; const storedSession = readImportSession(); if (storedSession?.active && storedSession.phase !== "complete") { setImportProgress(storedSession); if (storedSession.placeTitle) setPlaceTitle(storedSession.placeTitle); if (storedSession.albumId) setAlbumId(storedSession.albumId); if (storedSession.spot) setSpot(storedSession.spot); if (storedSession.generateStory) setGenerateStory(true); if (storedSession.storyPrompt) setStoryPrompt(storedSession.storyPrompt); } void loadImportDraft().then((storedItems) => { if (!active || !storedItems.length) return; const restoredItems = storedItems.filter((item) => item.file instanceof File).map((item) => ({ ...item, status: item.status === "uploading" ? "pending" as const : item.status, previewUrl: URL.createObjectURL(item.file) })); if (restoredItems.length) setItems((current) => current.length ? current : restoredItems); }).catch(() => undefined).finally(() => { if (active) { draftHydratedRef.current = true; setDraftReady(true); } }); return () => { active = false; }; }, []);
  useEffect(() => { let active = true; const loadRestoredTasks = async () => { try { const ids = [...new Set([...readImportTaskIds(), ...uploadedTaskIds.current])]; const result = await client.fetch<RestoredTask[]>(`*[_type == "photo" && ((_id in $ids) || aiClassification.status in ["queued", "processing", "error"])] | order(_updatedAt desc)[0...50]{ "id": _id, title, sourceFilename, "status": select(aiClassification.status == "approved" => "approved", aiClassification.status == "error" => "error", aiClassification.status == "processing" => "processing", "queued"), "error": aiClassification.error, "imageUrl": image.asset->url, altText }`, { ids }); if (active) setRestoredTasks(result); } catch { /* The import list remains usable when the background status query is unavailable. */ } }; void loadRestoredTasks(); const interval = window.setInterval(() => void loadRestoredTasks(), 4000); return () => { active = false; window.clearInterval(interval); }; }, [client]);
  useEffect(() => {
    if (!restoredTasks.length) return;
    setItems((current) => {
      let changed = false;
      const next = current.map((item) => {
        if (!item.documentId) return item;
        const task = restoredTasks.find((candidate) => candidate.id === item.documentId);
        if (!task) return item;
        const status: ImportStatus = task.status === "approved" ? "complete" : task.status === "processing" ? "processing" : task.status === "error" ? "error" : "imported";
        const error = task.status === "error" ? task.error : undefined;
        if (item.status === status && item.error === error && item.documentId === task.id) return item;
        changed = true;
        return { ...item, status, documentId: task.id, error };
      });
      return changed ? next : current;
    });
  }, [restoredTasks]);
  useEffect(() => { itemsRef.current = items; }, [items]); useEffect(() => () => { itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl)); }, []);
  useEffect(() => { if (draftHydratedRef.current) void saveImportDraft(items).catch(() => undefined); }, [items]);
  useEffect(() => { if (!importProgress || !draftHydratedRef.current) return; const session = readImportSession(); writeImportSession(importProgress, session?.itemIds?.length ? session.itemIds : items.map((item) => item.id), importProgress.phase !== "complete", { placeTitle: placeTitle.trim(), spot: spot.trim(), albumId, generateStory, storyPrompt: storyPrompt.trim() }); }, [albumId, generateStory, importProgress, items, placeTitle, spot, storyPrompt]);

  const queuedItems = items.filter((item) => !item.documentId && ["pending", "uploading", "error"].includes(item.status));
  const pendingItems = queuedItems.filter((item) => item.status !== "uploading");
  const folder = queuedItems.find((item) => item.folder)?.folder;
  const folderBlocked = !!folder && (isLoadingAlbums || albumLoadFailed || !!folderIssue(folder, albums));
  const cannotImport = isImporting || isReading || folderBlocked || !pendingItems.length;
  const visibleAlbums = albums.filter((album) => album.isVisible !== false && !album._id.startsWith("drafts."));
  const changeFolder = (plan: FolderPlan) => setItems((current) => current.map((item) =>
    item.folder && !item.documentId ? { ...item, folder: plan } : item));
  const completedTaskIds = useMemo(() => new Set(restoredTasks.filter((task) => task.status === "approved").map((task) => task.id)), [restoredTasks]);
  const visibleItems = useMemo(() => items.filter((item) => !((item.documentId && completedTaskIds.has(item.documentId)) || item.status === "complete" || item.status === "skipped") && ["pending", "uploading", "error", "deleting"].includes(item.status)), [completedTaskIds, items]);
  const currentDocumentIds = useMemo(() => new Set(items.map((item) => item.documentId).filter(Boolean)), [items]);
  const visibleRestoredTasks = useMemo(() => restoredTasks.filter((task) => !currentDocumentIds.has(task.id)), [currentDocumentIds, restoredTasks]);
  useEffect(() => {
    if (activeImportRun || !draftHydratedRef.current || !items.length) return;
    const session = readImportSession();
    if (!session?.active || session.phase === "complete") return;
    const trackedIds = new Set(session.itemIds);
    const trackedItems = items.filter((item) => trackedIds.has(item.id));
    if (!trackedItems.length) return;
    const uploading = trackedItems.some((item) => item.status === "pending" || item.status === "uploading");
    const processing = trackedItems.some((item) => item.status === "imported" || item.status === "processing");
    const activeItems = trackedItems.filter((item) => ["pending", "uploading", "imported", "processing"].includes(item.status));
    const failed = trackedItems.filter((item) => item.status === "error" && !item.documentId).length;
    const imported = trackedItems.filter((item) => item.documentId).length;
    const nextPhase: ImportProgress["phase"] = uploading ? "uploading" : processing ? "processing" : "complete";
    const nextCurrent = activeItems[0]?.title;
    setImportProgress((current) => {
      const total = session.total || trackedItems.length;
      const skipped = trackedItems.filter((item) => item.status === "skipped").length;
      const nextProcessed = imported + skipped + failed;
      const next: ImportProgress = { total, processed: nextProcessed, imported, skipped, failed, currentPercent: nextPhase === "processing" ? 0 : current?.currentPercent ?? session.currentPercent, current: nextCurrent, phase: nextPhase };
      if (current && JSON.stringify(current) === JSON.stringify(next)) return current;
      return next;
    });
  }, [items]);
  useEffect(() => {
    if (importProgress?.phase !== "complete") return;
    const session = readImportSession();
    const trackedIds = new Set(session?.itemIds ?? []);
    if (!trackedIds.size) return;
    setItems((current) => {
      const finished = current.filter((item) => trackedIds.has(item.id) && (item.documentId || item.status === "skipped"));
      if (!finished.length) return current;
      finished.forEach((item) => URL.revokeObjectURL(item.previewUrl));
      const finishedIds = new Set(finished.map((item) => item.id));
      return current.filter((item) => !finishedIds.has(item.id));
    });
  }, [importProgress]);
  const addSelection = async (selection: Promise<ImportSelection>) => {
    if (!draftReady || reading.current || activeImportRun) { await selection.catch(() => undefined); return; }
    reading.current = true;
    setIsReading(true);
    setError(undefined);
    try {
      const { files, folderName } = await selection;
      if (queuedItems.length && (folder || folderName)) throw new Error("请先完成或移除当前待导入照片，再添加新的批次。");
      const images = files.filter((file) => file.type.startsWith("image/") || /\.(jpe?g|png|webp|tiff?|heic)$/i.test(file.name));
      if (!images.length) throw new Error("没有找到可导入的图片文件。");
      const plan: FolderPlan | undefined = folderName ? { source: folderName, title: folderName.trim(), mode: "auto" } : undefined;
      if (plan) {
        setAlbums(await loadAlbums(client));
        setAlbumLoadFailed(false);
      }
      const added: ImportItem[] = [];
      // Limit simultaneous image decodes for folders containing many full-size originals.
      for (let offset = 0; offset < images.length; offset += 4) {
        const batch = await Promise.all(images.slice(offset, offset + 4).map(async (file, index) => {
          const title = basename(file.name).trim() || `照片 ${offset + index + 1}`;
          const [exif, dimensions] = await Promise.all([readExif(file), readImageDimensions(file)]);
          const id = plan ? crypto.randomUUID() : `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2)}`;
          return { id, file, title, slug: makeSlug(title), folder: plan,
            previewUrl: URL.createObjectURL(file), exif, dimensions, status: "pending" as const };
        }));
        added.push(...batch);
      }
      setMessage(undefined);
      setResultAlbum(undefined);
      setImportProgress(null);
      setItems((current) => [...current, ...added]);
    } catch (reason) { setError(formatImportError(reason)); }
    finally { reading.current = false; setIsReading(false); }
  };
  const onFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length) void addSelection(Promise.resolve().then(() =>
      input === folderInput.current ? selectedFolder(files) : { files }));
  };
  const cancelFolder = () => {
    queuedItems.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    const removed = new Set(queuedItems.map((item) => item.id));
    setItems((current) => current.filter((item) => !removed.has(item.id)));
    setError(undefined);
  };
  const removeItem = (id: string) => { setItems((current) => { const item = current.find((candidate) => candidate.id === id); if (item) URL.revokeObjectURL(item.previewUrl); return current.filter((candidate) => candidate.id !== id); }); };
  const updateManualLocation = (id: string, value: string) => { setItems((current) => current.map((item) => item.id === id ? { ...item, manualLocation: value } : item)); };
  const deletePhotoDocumentAndAsset = async (documentId: string) => {
    const photo = await client.fetch<{ _id: string; assetId?: string } | null>(`*[_id == $id][0]{_id,"assetId": image.asset._ref}`, { id: documentId });
    if (!photo) {
      forgetImportTask(documentId);
      return;
    }
    const assetId = photo.assetId;
    await client.delete(documentId);
    forgetImportTask(documentId);
    if (!assetId) return;
    const remainingReferences = await client.fetch<number>(`count(*[references($assetId)])`, { assetId });
    if (!remainingReferences) await client.delete(assetId);
  };
  const deleteImportedPhoto = async (item: ImportItem) => { if (!item.documentId || !["complete", "imported", "processing", "error"].includes(item.status)) return; if (!window.confirm(`确定删除“${item.title}”这张照片吗？此操作会删除照片文档。`)) return; setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "deleting" } : candidate)); try { setResultAlbum(undefined); await deletePhotoDocumentAndAsset(item.documentId); URL.revokeObjectURL(item.previewUrl); setItems((current) => current.filter((candidate) => candidate.id !== item.id)); setMessage(`已删除“${item.title}”的照片文档。`); } catch (reason) { setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "error", error: formatImportError(reason) } : candidate)); setError(`删除“${item.title}”失败，请打开照片文档后重试。`); } };
  const ensurePlace = async () => { const title = placeTitle.trim(); if (!title) return undefined; const existing = places.find((place) => place.title === title); if (existing) return existing._id; const existingId = await client.fetch<string | null>(`*[_type == "place" && title == $title][0]._id`, { title }); if (existingId) return existingId; const created = await client.create({ _type: "place", title, slug: { _type: "slug", current: makeSlug(title) }, isVisible: true, sortOrder: 100 }); setPlaces((current) => [...current, { _id: created._id, title }].sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))); return created._id; };

  const importPhotos = async (resume?: StoredImportSession) => {
    if (activeImportRun || reading.current) return;
    const tracked = resume ? new Set(resume.itemIds) : undefined;
    const batch = itemsRef.current.filter((item) => !tracked || tracked.has(item.id));
    const importCandidates = batch.filter((item) => !item.documentId && (item.status === "pending" || item.status === "uploading" || (!resume && item.status === "error")));
    if (!importCandidates.length) { setError("请先拖入或选择照片。"); return; }
    const invalidLocation = importCandidates.find((item) => item.manualLocation?.trim() && !normalizeLocation(item.manualLocation));
    if (invalidLocation) {
      setError(`“${invalidLocation.title}”的地图坐标格式不正确，请输入“纬度, 经度”，例如 22.37250, 114.37524。`);
      return;
    }
    activeImportRun = true;
    const imported = resume ? batch.filter((item) => item.documentId).length : 0;
    const skipped = resume ? batch.filter((item) => item.status === "skipped").length : 0;
    const failed = resume ? batch.filter((item) => item.status === "error" && !item.documentId).length : 0;
    const initialProgress: ImportProgress = { total: resume?.total ?? importCandidates.length, processed: imported + skipped + failed,
      imported, skipped, failed, currentPercent: 0, phase: "preparing" };
    writeImportSession(initialProgress, resume?.itemIds ?? importCandidates.map((item) => item.id), true, { placeTitle: placeTitle.trim(), spot: spot.trim(), albumId, generateStory, storyPrompt: storyPrompt.trim() });
    setIsImporting(true); setResultAlbum(undefined); setError(undefined); setMessage(undefined); setImportProgress(initialProgress);
    try {
      const plan = importCandidates[0].folder;
      let destinationId = albumId;
      let destinationTitle = "";
      let albumToCreate: Awaited<ReturnType<typeof newFolderAlbum>> | undefined;
      if (plan) {
        const fresh = await loadAlbums(client);
        setAlbums(fresh);
        setAlbumLoadFailed(false);
        const issue = folderIssue(plan, fresh);
        if (issue) throw new Error(issue);
        destinationTitle = plan.title.trim();
        if (plan.mode === "merge" && plan.albumId) destinationId = plan.albumId;
        else {
          albumToCreate = await newFolderAlbum(destinationTitle, fresh);
          destinationId = albumToCreate._id;
        }
      }
      const placeId = await ensurePlace();
      const selectedNames = importCandidates.map((item) => item.file.name);
      const existingNames = plan ? [] : await client.fetch<string[]>(
        `*[_type == "photo" && sourceFilename in $names].sourceFilename`, { names: selectedNames });
      const lastSortOrder = (await client.fetch<number | null>(`*[_type == "photo"] | order(sortOrder desc)[0].sortOrder`)) ?? 0;
      let importedCount = initialProgress.imported;
      let skippedCount = initialProgress.skipped;
      let failedCount = initialProgress.failed;
      setImportProgress((current) => current ? { ...current, phase: "uploading" } : current);
      const updateTransfer = (index: number, patch: Partial<ActiveTransfer>) => {
        setTransfers((current) => current.map((row) => row.index === index ? { ...row, ...patch } : row));
      };
      const queue = readyUploads(importCandidates.length, async (index, signal) => {
        const item = importCandidates[index];
        if (existingNames.includes(item.file.name)) return { index, status: "skipped" };
        const position = initialProgress.processed + index + 1;
        setTransfers((current) => [...current, { name: item.file.name, index: position, percent: 0, stage: "upload" }]);
        setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "uploading", error: undefined } : candidate));
        const asset = await uploadImage(client, item.file, (percent) => updateTransfer(position, { percent }), signal);
        updateTransfer(position, { percent: 100, stage: "ready" });
        return { index, status: "uploaded", asset };
      });
      for await (const result of queue) {
        const item = importCandidates[result.index];
        const position = initialProgress.processed + result.index + 1;
        let creatingRecord = false;
        try {
          if (result.status === "skipped") {
            skippedCount++;
            setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "skipped" } : candidate));
            setImportProgress((current) => current ? { ...current, processed: current.processed + 1, skipped: current.skipped + 1 } : current);
            continue;
          }
          if (result.status === "error") throw result.error;
          const uploadResult = result.asset;
          creatingRecord = true;
          updateTransfer(position, { stage: "save" });
          const slugTaken = await client.fetch<number>(`count(*[_type == "photo" && slug.current == $slug])`, { slug: item.slug }); const slug = slugTaken ? `${item.slug}-${item.folder ? item.id : hashString(`${item.file.name}-${item.file.lastModified}`)}` : item.slug; const dimensions = uploadResult.metadata?.dimensions;
          const location = normalizeLocation(item.manualLocation) ?? item.exif.location;
          const manualCoordinates = normalizeLocation(item.manualLocation)?.split(",").map(Number);
          const geo = manualCoordinates?.length === 2
            ? { latitude: manualCoordinates[0], longitude: manualCoordinates[1], source: "manual", visibility: "exact" }
            : item.exif.latitude != null && item.exif.longitude != null
              ? { latitude: item.exif.latitude, longitude: item.exif.longitude, source: "exif", visibility: "exact" }
              : undefined;
          const photo = { ...(plan ? { _id: item.id } : {}), _type: "photo", title: item.exif.description || item.title, slug: { _type: "slug", current: slug }, image: { _type: "image", asset: { _type: "reference", _ref: uploadResult._id } }, altText: item.exif.description || item.title, ...(destinationId ? { album: { _type: "reference", _ref: destinationId } } : {}), ...(placeId ? { place: { _type: "reference", _ref: placeId } } : {}), ...(spot.trim() ? { spot: spot.trim() } : {}), aiClassification: { status: "queued", generateStory, prompt: storyPrompt.trim() }, sortOrder: lastSortOrder + result.index + 1, isHidden: false, isHero: false, isFeatured: false, sourceFilename: item.file.name, ...(item.exif.date ? { date: item.exif.date } : {}), ...(location ? { location } : {}), ...(geo ? { geo } : {}), ...(item.exif.camera ? { camera: item.exif.camera } : {}), ...(item.exif.lens ? { lens: item.exif.lens } : {}), ...(item.exif.aperture ? { aperture: item.exif.aperture } : {}), ...(item.exif.shutter ? { shutter: item.exif.shutter } : {}), ...(item.exif.iso ? { iso: item.exif.iso } : {}), ...(item.exif.focalLength ? { focalLength: item.exif.focalLength } : {}), ...((dimensions?.width && dimensions?.height) || (item.dimensions?.width && item.dimensions?.height) ? { dimensions: { _type: "object", width: dimensions?.width || item.dimensions?.width, height: dimensions?.height || item.dimensions?.height } } : {}) };
          if (plan && !albumToCreate) {
            const duplicate = await client.fetch<number>(`count(*[_type == "photo" && album._ref == $album && image.asset._ref == $asset])`,
              { album: destinationId, asset: uploadResult._id }, { perspective: "published" });
            if (duplicate) {
              skippedCount++;
              setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "skipped" } : candidate));
              setImportProgress((current) => current ? { ...current, processed: current.processed + 1, skipped: current.skipped + 1 } : current);
              continue;
            }
          }
          let photoId: string;
          if (albumToCreate && plan) {
            photoId = item.id;
            await client.transaction().create(albumToCreate).create({ ...photo, _id: photoId }).commit();
            const createdAlbum = { ...albumToCreate, count: 1 };
            setAlbums((current) => [...current, createdAlbum]);
            changeFolder({ ...plan, mode: "merge", albumId: destinationId, title: destinationTitle });
            albumToCreate = undefined;
          } else {
            const saved = await client.create(photo);
            photoId = saved._id;
          }

          importedCount += 1;
          uploadedTaskIds.current.add(photoId);
          rememberImportTask(photoId);
          setRestoredTasks((current) => current.some((task) => task.id === photoId) ? current : [
            { id: photoId, title: photo.title, sourceFilename: item.file.name, imageUrl: uploadResult.url, status: "queued" },
            ...current,
          ]);
          setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "imported", documentId: photoId } : candidate));
          setImportProgress((current) => current ? { ...current, processed: current.processed + 1, imported: current.imported + 1, currentPercent: 0 } : current);
        } catch (reason) {
          if (albumToCreate && creatingRecord) {
            setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "pending" } : candidate));
            const fresh = await loadAlbums(client);
            setAlbums(fresh);
            if (plan && folderIssue(plan, fresh)) {
              throw new Error("同名相册刚刚被创建，请选择相册后再继续导入。");
            }
          }
          failedCount += 1; setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "error", error: (creatingRecord ? "建立照片记录失败。" : "上传图片失败。") + formatImportError(reason) } : candidate)); setImportProgress((current) => current ? { ...current, processed: current.processed + 1, failed: current.failed + 1, currentPercent: 0 } : current);
        } finally { setTransfers((current) => current.filter((row) => row.index !== position)); }
      }
      if (failedCount) setError(failedCount + " 张照片导入失败，请查看照片下方的原因后重试。");
      if (importedCount || skippedCount) {
        const skipped = skippedCount ? "，跳过 " + skippedCount + " 张重复照片" : "";
        if (plan) setResultAlbum(destinationId);
        const imported = plan ? `已将 ${importedCount} 张照片加入《${destinationTitle}》` : `已导入 ${importedCount} 张照片`;
        setMessage(imported + skipped + "。" + (importedCount ? "AI 在后台处理，可在下方查看状态。" : ""));
      }
      setImportProgress((current) => current ? { ...current, current: undefined, currentPercent: 0, phase: "complete" } : current);
    } catch (reason) { setError(formatImportError(reason)); setImportProgress((current) => current ? { ...current, current: undefined, currentPercent: 0, phase: "complete" } : current); } finally {
      setTransfers([]);
      setItems((current) => current.map((item) => item.status === "uploading" && !item.documentId ? { ...item, status: "pending" } : item));
      activeImportRun = false;
      setIsImporting(false);
    }
  };
  importPhotosRef.current = importPhotos;

  const retryAi = async (task: RestoredTask) => {
    if (task.status !== "error" || retryingTaskId) return;
    setResultAlbum(undefined);
    setRetryingTaskId(task.id);
    setError(undefined);
    try {
      await client.patch(task.id).set({ "aiClassification.status": "queued" }).unset(["aiClassification.error"]).commit();
      setRestoredTasks((current) => current.map((candidate) => candidate.id === task.id ? { ...candidate, status: "queued", error: undefined } : candidate));
      setMessage("已重新提交 AI 处理。");
    } catch (reason) {
      setError("重新提交 AI 失败。" + formatImportError(reason));
    } finally {
      setRetryingTaskId(undefined);
    }
  };
  useEffect(() => {
    if (!draftHydratedRef.current || sessionResumedRef.current || isImporting || activeImportRun || folderBlocked) return;
    const session = readImportSession();
    if (!session?.active || session.phase === "complete" || !items.length) return;
    const trackedIds = new Set(session.itemIds);
    const shouldResumeUpload = items.some((item) => trackedIds.has(item.id) && (item.status === "pending" || item.status === "uploading"));
    if (!shouldResumeUpload) return;
    sessionResumedRef.current = true;
    void importPhotosRef.current?.(session);
  }, [items, isImporting, restoredTasks, folderBlocked]);

  return <main style={{ maxWidth: 980, padding: 24, color: "#1f2937" }}>
    <header style={{ marginBottom: 24 }}><p style={{ margin: "0 0 6px", color: "#6b7280", fontSize: 13, fontWeight: 600 }}>照片库</p><h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.2 }}>导入照片</h1><p style={{ margin: "10px 0 0", color: "#4b5563", lineHeight: 1.5 }}>导入时会自动读取原图 EXIF，包括 GPS、拍摄日期、相机和镜头信息；随后由模型识别主体、时间 / 天气、标题、替代文本和图片说明。你可以为整批照片提供地点和手记提示词。</p></header>
    <section style={{ display: "grid", gap: 16, marginBottom: 24 }}><div style={{ display: "grid", gap: 14, padding: 16, border: "1px solid #e2e8f0", borderRadius: 10, background: "#f8fafc" }}><div><strong style={{ display: "block", fontSize: 16 }}>本批次信息</strong><span style={{ display: "block", marginTop: 5, color: "#64748b", fontSize: 13, lineHeight: 1.5 }}>相册用于归档照片；未选择相册时会保留在「全部照片」。地点用于照片库筛选，具体拍摄点会提供给模型用于标题和手记。</span></div>{!folder && <label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>相册（可选）</span><select value={albumId} onChange={(event) => setAlbumId(event.target.value)} disabled={isImporting || isLoadingAlbums} style={{ minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 12px", fontSize: 15, background: "#fff" }}><option value="">不指定相册（全部照片）</option>{visibleAlbums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}</select>{!isLoadingAlbums && !visibleAlbums.length ? <span style={{ color: "#64748b", fontSize: 12, fontWeight: 400 }}>还没有可选相册，请先在「照片库 → 相册」中创建。</span> : null}</label>}<label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>地点标签（可选）</span><input list="photo-place-options" value={placeTitle} onChange={(event) => setPlaceTitle(event.target.value)} disabled={isImporting || isLoadingPlaces} placeholder="例如：麦理浩径" style={{ minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 12px", fontSize: 15, background: "#fff" }} /><datalist id="photo-place-options">{places.map((place) => <option key={place._id} value={place.title} />)}</datalist></label><label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>具体拍摄点（可选）</span><input value={spot} onChange={(event) => setSpot(event.target.value)} disabled={isImporting} placeholder="例如：破边洲" style={{ minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 12px", fontSize: 15, background: "#fff" }} /></label><label style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 44, fontWeight: 600 }}><input type="checkbox" checked={generateStory} onChange={(event) => setGenerateStory(event.target.checked)} disabled={isImporting} style={{ width: 18, height: 18 }} />生成第一人称手记</label>{generateStory ? <label style={{ display: "grid", gap: 7, maxWidth: 680, fontWeight: 600 }}><span>手记提示词（可选）</span><textarea value={storyPrompt} onChange={(event) => setStoryPrompt(event.target.value)} disabled={isImporting} rows={4} placeholder="例如：写出徒步到达海边时的风和等待光线的过程。留空时根据照片、EXIF 和现有手记风格写作。" style={{ border: "1px solid #cbd5e1", borderRadius: 6, padding: 10, fontSize: 14, lineHeight: 1.5, resize: "vertical" }} /></label> : null}</div><input ref={inputRef} type="file" accept="image/*" multiple onChange={onFileInput} hidden />
      <input ref={(node) => { folderInput.current = node; node?.setAttribute("webkitdirectory", ""); }}
        type="file" multiple onChange={onFileInput} hidden />
      <div onDragOver={(event) => { event.preventDefault(); if (!isImporting) setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault(); setIsDragging(false);
          if (draftReady && !reading.current && !activeImportRun) void addSelection(droppedPhotos(event.dataTransfer));
        }}
        style={{ padding: 24, border: `2px dashed ${isDragging ? "#2563eb" : "#cbd5e1"}`, borderRadius: 10, textAlign: "center", background: isDragging ? "#eff6ff" : "#f8fafc" }}>
        <strong role="status">{isReading ? "正在读取照片…" : "拖入照片或一个相册文件夹"}</strong>
        <p>文件夹名将用作相册名，子文件夹里的照片也会一起导入。</p>
        <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 12 }}>
          <button type="button" disabled={!draftReady || isImporting || isReading} onClick={() => inputRef.current?.click()}>选择照片</button>
          <button type="button" disabled={!draftReady || isImporting || isReading} onClick={() => folderInput.current?.click()}>选择文件夹</button>
        </div>
      </div>
      {folder && <FolderAlbumPreview plan={folder} albums={albums} count={queuedItems.length} busy={isImporting}
        loading={isLoadingAlbums} onChange={changeFolder} onCancel={cancelFolder} />}
    </section>
    {importProgress && <ImportProgressPanel progress={importProgress} transfers={transfers} />}
    {error ? <div style={{ border: "1px solid #f2b8b5", background: "#fff5f5", borderRadius: 7, padding: 12, color: "#a5281b", marginBottom: 16 }}>{error}</div> : null}{message ? <div style={{ border: "1px solid #b7dfc5", background: "#f1fbf4", borderRadius: 7, padding: 12, color: "#136c3a", marginBottom: 16 }} role="status">{message} {resultAlbum && <button type="button" onClick={() =>
      replaceCurrent({ id: "photos.all", params: { album: resultAlbum } })
    }>查看相册</button>}</div> : null}
    {visibleRestoredTasks.length ? <section aria-label="已导入照片和 AI 状态" style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 16, marginBottom: 18, background: "#f8fafc" }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, marginBottom: 10 }}><h2 style={{ margin: 0, fontSize: 18 }}>已导入照片</h2><span style={{ color: "#64748b", fontSize: 13 }}>刷新后仍会保留</span></div><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>{visibleRestoredTasks.map((task) => <article key={task.id} style={{ display: "grid", gap: 10, border: "1px solid #e5e7eb", borderRadius: 8, padding: 10, minWidth: 0, background: "#fff" }}>{task.imageUrl ? <img src={task.imageUrl} alt={task.altText || ""} style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "cover", borderRadius: 5, background: "#e2e8f0" }} /> : <div aria-hidden="true" style={{ width: "100%", aspectRatio: "4 / 3", borderRadius: 5, background: "#e2e8f0" }} />}<div style={{ minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{task.title || task.sourceFilename || "未命名照片"}</strong><span style={{ display: "block", marginTop: 4, color: "#64748b", fontSize: 13 }}>{task.sourceFilename || ""}</span>{task.error ? <span style={{ display: "block", marginTop: 4, color: "#a5281b", fontSize: 12 }}>{task.error}</span> : null}</div><span style={{ color: task.status === "error" ? "#a5281b" : task.status === "approved" ? "#136c3a" : "#1d4ed8", fontSize: 13, fontWeight: 600 }}>{task.status === "queued" ? "等待 AI" : task.status === "processing" ? "AI 处理中" : task.status === "approved" ? "AI 已完成" : "AI 失败 · 照片已保存"}</span>{task.status === "error" && <button type="button" onClick={() => void retryAi(task)} disabled={!!retryingTaskId} style={{ minHeight: 44 }}>重试 AI</button>}</article>)}</div></section> : null}
     {visibleItems.length ? <section><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 10 }}><h2 style={{ margin: 0, fontSize: 18 }}>待处理照片（{visibleItems.length}）</h2><button type="button" onClick={() => void importPhotos()} disabled={cannotImport} style={{ minHeight: 44, border: 0, borderRadius: 6, padding: "0 16px", background: cannotImport ? "#cbd5e1" : "#1d4ed8", color: "#fff", fontWeight: 700, cursor: cannotImport ? "default" : "pointer" }}>{isImporting ? "正在导入…" : `导入 ${pendingItems.length} 张照片`}</button></div><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>{visibleItems.map((item) => <article key={item.id} style={{ display: "grid", gap: 10, border: "1px solid #e5e7eb", borderRadius: 8, padding: 10, minWidth: 0 }}><div style={{ position: "relative", overflow: "hidden", borderRadius: 5, background: "#eef2f5" }}><img src={item.previewUrl} alt="" style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "contain", background: "#eef2f5" }} /><span style={{ position: "absolute", top: 7, left: 7, padding: "4px 7px", borderRadius: 5, background: "rgba(15, 23, 42, .78)", color: "#fff", fontSize: 11, fontWeight: 700 }}>{orientationLabel(item.dimensions)}</span></div><div style={{ minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</strong><span style={{ display: "block", marginTop: 4, color: "#64748b", fontSize: 13, lineHeight: 1.45 }}>{[item.exif.date, item.manualLocation ? `手动 GPS ${item.manualLocation}` : item.exif.location ? `GPS ${item.exif.location}` : "未读取到 GPS", item.exif.camera, item.exif.lens, item.exif.iso ? `ISO ${item.exif.iso}` : undefined].filter(Boolean).join(" · ") || "未读取到 EXIF，可导入后手动补充"}</span><label style={{ display: "grid", gap: 4, marginTop: 8 }}><span style={{ color: "#475569", fontSize: 12, fontWeight: 600 }}>地图坐标（可选）</span><input value={item.manualLocation ?? ""} onChange={(event) => updateManualLocation(item.id, event.target.value)} disabled={isImporting || !!item.documentId || (item.status !== "pending" && item.status !== "error")} placeholder={item.exif.location ?? "纬度, 经度，例如 22.37250, 114.37524"} aria-label={`${item.title} 的地图坐标`} style={{ minHeight: 38, border: "1px solid #cbd5e1", borderRadius: 5, padding: "0 9px", fontSize: 12, background: "#fff" }} /></label>{item.error ? <span style={{ display: "block", marginTop: 4, color: "#a5281b", fontSize: 12 }}>{item.error}</span> : null}</div><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><span style={{ color: item.status === "error" ? "#a5281b" : ["complete", "imported"].includes(item.status) ? "#136c3a" : "#64748b", fontSize: 13 }}>{statusLabel(item.status)}</span>{!item.documentId && (item.status === "pending" || item.status === "error") ? <button type="button" onClick={() => removeItem(item.id)} aria-label={`移除 ${item.title}`} style={{ minWidth: 44, minHeight: 44, border: 0, background: "transparent", color: "#64748b", cursor: "pointer" }}>移除</button> : null}{["complete", "imported", "processing", "error"].includes(item.status) && item.documentId ? <button type="button" onClick={() => void deleteImportedPhoto(item)} aria-label={`删除 ${item.title}`} style={{ minWidth: 44, minHeight: 44, border: 0, background: "transparent", color: "#a5281b", cursor: "pointer" }}>删除</button> : null}</div></article>)}</div></section> : null}
  </main>;
}
