import { useEffect, useRef, useState } from "react";
import exifr from "exifr";
import { useClient, useCurrentUser } from "sanity";
import { usePaneRouter } from "sanity/structure";
import { FolderAlbumPreview } from "./FolderAlbumPreview";
import { folderIssue, loadAlbums, newFolderAlbum, type FolderPlan, type ImportAlbum } from "./folderAlbums";
import { droppedPhotos, selectedFolder, type ImportSelection } from "./photoFolderSelection";
import { batchAssets, readImportIndex, type ImportAsset } from "./photoImportAssets";
import { writeReadyRecords, type ReadyRecord } from "./photoImportRecords";
import { LiveCoverPicker } from "./LiveCoverPicker";
import type { LiveCover } from "./liveVideo";
import { captureDate } from "../../src/lib/captureTime";

import { captureLocal, defaults, importSettings, mapPreview, needsLocationSuggestion, pendingImport, restoreOptions, type ImportOptions } from "./importPolicy";
import { ImportPrivacy } from "./ImportPrivacy";
import { createImportSuggestions, type SuggestionProgress } from "./importSuggestions";
import { requestMapSuggestion } from "./mapSuggestionRequest";
import "./importPanels.css";

type Place = { _id: string; title: string };
type ExifData = { date?: string; capturedLocal?: string; cameraDateRead?: true; location?: string; latitude?: number; longitude?: number; camera?: string; lens?: string; aperture?: string; shutter?: string; iso?: number; focalLength?: string; description?: string };
type ImportStatus = "pending" | "uploading" | "imported" | "processing" | "complete" | "skipped" | "error" | "deleting";
type LiveClip = { video: File; hasAudio?: boolean; sourceFilename: string; time: number; duration: number };
type ImportItem = { folder?: FolderPlan; id: string; file: File; live?: LiveClip; title: string; slug: string; filenameInLibrary?: boolean; previewUrl: string; exif: ExifData; dimensions?: { width: number; height: number }; manualLocation?: string; status: ImportStatus; documentId?: string; error?: string };
type StoredImportItem = Omit<ImportItem, "previewUrl">;
type ImportProgress = { total: number; processed: number; imported: number; skipped: number; failed: number; currentPercent: number; current?: string; saving?: boolean; phase: "preparing" | "uploading" | "processing" | "complete" };
type StoredImportSession = ImportProgress & { activeIds?: string[]; pendingLocations?: string[]; batchId?: string; options?: ImportOptions; itemIds: string[]; startedAt: string; active: boolean; placeTitle?: string; spot?: string; albumId?: string; generateStory?: boolean; storyPrompt?: string };

const clientApiVersion = "2025-02-19";
const importSessionStorageKey = "sanity-photo-import-session";
const importDraftDbName = "sanity-photo-import-drafts";
const importDraftStoreName = "items";
let activeImportRun = false;
function newImportId() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) => word.toString(16).padStart(8, "0")).join("");
}
const basename = (filename: string) => filename.replace(/\.[^.]+$/, "");
const sourceName = (item: ImportItem) => item.live?.sourceFilename ?? item.file.name;
const isLiveClip = (file: File) => /^(video\/(mp4|quicktime|x-m4v))$/i.test(file.type) || /\.(mov|mp4|m4v)$/i.test(file.name);
function hashString(value: string) { let hash = 0; for (let index = 0; index < value.length; index += 1) hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0; return (hash >>> 0).toString(36); }
function makeSlug(value: string) { const ascii = value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase(); return (ascii || `photo-${hashString(value)}`).slice(0, 88); }
function toStringValue(value: unknown) { return typeof value === "string" || typeof value === "number" ? String(value) : undefined; }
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
  const date = captureDate(tags);
  return { date, capturedLocal: captureLocal(tags, date), cameraDateRead: true, location: formatLocation(tags), ...(validGps ? { latitude, longitude } : {}), camera: [make, model].filter(Boolean).join(" ") || undefined, lens, aperture: fNumber == null ? undefined : `f/${Number(fNumber).toFixed(1)}`, shutter: exposure == null ? undefined : `${exposure}s`, iso: Number.isFinite(isoValue) ? isoValue : undefined, focalLength: focal ? `${focal}mm` : undefined, description: toStringValue(tags.ImageDescription ?? tags.Title) };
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
      exifr.parse(file, {
        tiff: true, ifd0: { reviveValues: false }, exif: { reviveValues: false },
        gps: true, xmp: true, mergeOutput: true,
      }),
      exifr.gps(file).catch(() => undefined),
    ]);
    const tags = { ...((parsed ?? {}) as Record<string, unknown>), ...((gps ?? {}) as Record<string, unknown>) };
    return formatExif(tags);
  } catch {
    return {};
  }
}

async function prepareSelection(files: File[], folder: FolderPlan | undefined, signal: AbortSignal, report: (message: string) => void) {
  const items: StoredImportItem[] = [];
  const errors: string[] = [];
  const base = (file: File, index: number) => {
    const title = basename(file.name).trim() || `照片 ${index + 1}`;
    return { id: newImportId(), title, slug: makeSlug(title), folder, status: "pending" as const };
  };
  for (let index = 0; index < files.length;) {
    signal.throwIfAborted();
    const file = files[index];
    if (isLiveClip(file)) {
      // Decode only one video at a time on mobile. Keep the converted MP4 and
      // chosen JPEG in the normal draft so retrying never needs the original.
      const update = (message: string) => report(`${index + 1} / ${files.length} · ${file.name} · ${message}`);
      try {
        update("正在准备实况…");
        const { prepareLiveVideo } = await import("./liveVideo");
        const { video, date, cover, hasAudio } = await prepareLiveVideo(file, signal, update);
        items.push({ ...base(file, index), file: cover.file, dimensions: cover.dimensions,
          exif: { date, cameraDateRead: true },
          live: { sourceFilename: file.name, video, hasAudio, time: cover.time, duration: cover.duration } });
      } catch (reason) {
        signal.throwIfAborted();
        errors.push(`${file.name}：${formatImportError(reason)}`);
      }
      index++;
      continue;
    }
    report("");
    const start = index;
    while (index < files.length && index - start < 4 && !isLiveClip(files[index])) index++;
    items.push(...await Promise.all(files.slice(start, index).map(async (image, offset) => {
      const [exif, dimensions] = await Promise.all([readExif(image), readImageDimensions(image)]);
      return { ...base(image, start + offset), file: image, exif, dimensions };
    })));
  }
  return { items, errors };
}

function uploadAsset(client: ReturnType<typeof useClient>, kind: "image" | "file", file: File, onProgress: (percent: number) => void, signal: AbortSignal) {
  return new Promise<ImportAsset>((resolve, reject) => {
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
    if (signal.aborted) { abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    try {
      const options = { filename: file.name, ...(file.type ? { contentType: file.type } : {}) };
      const upload = kind === "file" ? client.observable.assets.upload("file", file, options)
        : client.observable.assets.upload("image", file, options);
      subscription = upload.subscribe({
        next(event) {
          if (event.type === "response") {
            stop();
            if (event.body?.document?._id) resolve(event.body.document);
            else reject(new Error("未收到资源 ID，请重试。"));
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
          reject(new Error("上传连接已结束，未收到资源确认，请重试。"));
        },
      });
    } catch (reason) { stop(); reject(reason); }
  });
}

type ActiveTransfer = { name: string; index: number; percent: number; stage: "upload" | "ready" | "save" };
type PreparedUpload =
  | { index: number; status: "skipped" }
  | { index: number; status: "uploaded"; asset: ImportAsset; videoId?: string; date?: string; capturedLocal?: string }
  | { index: number; status: "error"; error: unknown };

// Keep four transfers running even while Studio is saving a group of documents.
// Bound the queue of confirmed assets so writes apply backpressure on large imports.
async function* readyUploads(count: number, paused: () => boolean, prepare: (index: number, signal: AbortSignal) => Promise<PreparedUpload>) {
  const controller = new AbortController();
  const ready: PreparedUpload[] = [];
  const slots = 4;
  let next = 0;
  let uploading = 0;
  let notify: (() => void) | undefined;
  function completed(result: PreparedUpload) {
    uploading--;
    if (controller.signal.aborted) return;
    ready.push(result);
    fillSlots();
    notify?.();
  }
  function fillSlots() {
    while (!paused() && next < count && uploading < slots && uploading + ready.length < slots * 2) {
      const index = next++;
      uploading++;
      void prepare(index, controller.signal).then(completed, (error) => completed({ index, status: "error", error }));
    }
  }
  try {
    fillSlots();
    while (uploading || ready.length) {
      if (!ready.length) await new Promise<void>((resolve) => { notify = resolve; });
      notify = undefined;
      const group = ready.splice(0, slots);
      fillSlots();
      yield group;
    }
  } finally { controller.abort(); }
}

function ImportProgressPanel({ progress, transfers }: { progress: ImportProgress; transfers: ActiveTransfer[] }) {
  const { total, processed, phase } = progress;
  // Each photo has equal weight. Reaching 100% requires a final outcome for every photo.
  const activePercent = transfers.reduce((sum, file) => sum + file.percent, 0);
  const percent = total > 0 && processed === total ? 100
    : Math.min(99, Math.floor((processed * 100 + activePercent) / (total || 1)));
  return <section aria-label="照片导入进度" style={{ border: "1px solid #bfdbfe", borderRadius: 10, padding: 16, marginBottom: 16, background: "var(--gi-tint, #eff6ff)" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
      <strong>{phase === "complete" ? "照片导入结束" : "整批导入进度"} {percent}%</strong>
      <span>已处理 {processed} / {total}</span>
    </div>
    <progress aria-label="整批导入进度" value={percent} max={100}
      aria-valuetext={`${percent}%，已处理 ${processed} / ${total} 张`} style={{ width: "100%", accentColor: "#2563eb" }} />
    {phase === "preparing" && <div>正在准备导入…</div>}
    {phase === "processing" && <div>照片已入库，AI 正在后台处理。</div>}
    {transfers.map((file) => <div key={file.index}>
      第 {file.index} / {total} 张 · {file.name} · {file.stage === "save" ? "正在保存照片记录" :
        file.stage === "ready" ? "原图已确认，等候入库" : file.percent >= 100 ? "文件已发送，等待服务器确认" :
          `正在上传 ${Math.floor(file.percent)}%`}
    </div>)}
    <div role="status" style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 8, fontSize: 13 }}>
      <span>成功 {progress.imported}</span><span>跳过 {progress.skipped}</span>
      {progress.failed > 0 && <span style={{ color: "var(--gi-error, #b91c1c)" }}>失败 {progress.failed}</span>}
    </div>
  </section>;
}
function statusLabel(status: ImportStatus) { if (status === "uploading") return "正在上传"; if (status === "processing") return "AI 处理中"; if (status === "deleting") return "正在删除"; if (status === "imported") return "已上传，等待 AI"; if (status === "complete") return "已完成"; if (status === "skipped") return "已跳过（重复照片）"; if (status === "error") return "导入失败"; return "待导入"; }
function formatImportError(reason: unknown) { if (reason instanceof Error && reason.message) return reason.message; if (reason && typeof reason === "object") { const candidate = reason as { message?: unknown; response?: { body?: { error?: { description?: unknown } } } }; const apiMessage = candidate.response?.body?.error?.description; if (typeof apiMessage === "string" && apiMessage) return apiMessage; if (typeof candidate.message === "string" && candidate.message) return candidate.message; } return "请检查登录状态、图片格式和网络连接后重试。"; }
function readImportSession(scope: string): StoredImportSession | null {
  if (typeof window === "undefined") return null;
  try {
    const value = JSON.parse(window.localStorage.getItem(importSessionStorageKey + "." + scope) || "null") as Partial<StoredImportSession> | null;
    if (!value || !Array.isArray(value.itemIds) || typeof value.total !== "number" || typeof value.phase !== "string") return null;
    return { activeIds: Array.isArray(value.activeIds) ? value.activeIds.filter(item => typeof item === "string") : undefined,
      pendingLocations: Array.isArray(value.pendingLocations) ? value.pendingLocations.filter(id => typeof id === "string") : undefined,
      batchId: typeof value.batchId === "string" ? value.batchId : undefined, options: restoreOptions(value.options),
      total: value.total, processed: Number(value.processed) || 0, imported: Number(value.imported) || 0, skipped: Number(value.skipped) || 0, failed: Number(value.failed) || 0, currentPercent: Number(value.currentPercent) || 0, current: typeof value.current === "string" ? value.current : undefined, phase: value.phase as ImportProgress["phase"], itemIds: value.itemIds.filter((item): item is string => typeof item === "string"), startedAt: typeof value.startedAt === "string" ? value.startedAt : new Date().toISOString(), active: value.active !== false, placeTitle: typeof value.placeTitle === "string" ? value.placeTitle : undefined, spot: typeof value.spot === "string" ? value.spot : undefined, albumId: typeof value.albumId === "string" ? value.albumId : undefined, generateStory: value.generateStory === true, storyPrompt: typeof value.storyPrompt === "string" ? value.storyPrompt : undefined };
  } catch { return null; }
}
function writeImportSession(scope: string, session: StoredImportSession) {
  try {
    window.localStorage.setItem(importSessionStorageKey + "." + scope, JSON.stringify(session));
    return true;
  } catch { return false; }
}
function openImportDraftDb() { return new Promise<IDBDatabase>((resolve, reject) => { if (typeof window === "undefined" || !window.indexedDB) { reject(new Error("IndexedDB unavailable")); return; } const request = window.indexedDB.open(importDraftDbName, 1); request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(importDraftStoreName)) request.result.createObjectStore(importDraftStoreName, { keyPath: "id" }); }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error("IndexedDB open failed")); }); }
// Some WebKit storage modes reject File objects in IndexedDB. Only in that
// case use structured-cloneable bytes, keeping the normal large-folder path cheap.
type FileBytes = { bytes: ArrayBuffer; name: string; type: string; lastModified: number };
type DraftRow = Omit<StoredImportItem, "file" | "live"> & {
  scope?: string;
  file: File | FileBytes;
  live?: Omit<LiveClip, "video"> & { video: File | FileBytes };
};
function restoreFile(file: File | FileBytes) {
  return file instanceof File ? file : new File([file.bytes], file.name, { type: file.type, lastModified: file.lastModified });
}
async function fileBytes(file: File): Promise<FileBytes> {
  return { bytes: await file.arrayBuffer(), name: file.name, type: file.type, lastModified: file.lastModified };
}
async function loadImportDraft(scope: string): Promise<StoredImportItem[]> {
  const db = await openImportDraftDb();
  try {
    const rows = await new Promise<DraftRow[]>((resolve, reject) => {
      const request = db.transaction(importDraftStoreName, "readonly").objectStore(importDraftStoreName).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return rows.filter(row => (!row.scope || row.scope === scope) &&
      (row.file instanceof File || row.file?.bytes instanceof ArrayBuffer)).map(row => ({
      ...row, file: restoreFile(row.file),
      live: row.live && { ...row.live, video: restoreFile(row.live.video) },
    }));
  } finally { db.close(); }
}
let useByteDrafts = false;
async function saveDraftChanges(scope: string, changed: ImportItem[], removed: string[]) {
  if (!changed.length && !removed.length) return;
  const db = await openImportDraftDb();
  try {
    const write = (rows: DraftRow[]) => new Promise<void>((resolve, reject) => {
      const tx = db.transaction(importDraftStoreName, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write failed"));
      const store = tx.objectStore(importDraftStoreName);
      for (const id of removed) store.delete(id);
      for (const item of rows) store.put({ ...item, scope });
    });
    if (!useByteDrafts || !changed.length) {
      try { await write(changed); return; }
      catch (reason) {
        if (!(reason instanceof DOMException) || !["UnknownError", "DataCloneError"].includes(reason.name) || !changed.length) throw reason;
        useByteDrafts = true;
      }
    }
    const packed: DraftRow[] = [];
    for (const item of changed) {
      packed.push({ ...item, file: await fileBytes(item.file),
        live: item.live && { ...item.live, video: await fileBytes(item.live.video) } });
    }
    await write(packed);
  } finally { db.close(); }
}

// Compare against the last committed state. While IndexedDB is writing, only
// the latest pending snapshot is needed for recovery.
function createDraftWriter(scope: string, report: (success: boolean) => void) {
  let committed = new Map<string, ImportItem | undefined>();
  let pending: ImportItem[] | undefined;
  let writing = false;
  return {
    restore(stored: StoredImportItem[], restored: ImportItem[]) {
      for (const item of stored) committed.set(item.id, undefined);
      for (const item of restored) if ((item as DraftRow).scope === scope) committed.set(item.id, item);
    },
    async save(items: ImportItem[]) {
      pending = items;
      if (writing) return;
      writing = true;
      try {
        while (pending) {
          const snapshot = pending;
          pending = undefined;
          const next = new Map(snapshot.map((item) => [item.id, item]));
          const changed = snapshot.filter((item) => committed.get(item.id) !== item);
          const removed = Array.from(committed.keys()).filter((id) => !next.has(id));
          try {
            if (!changed.length && !removed.length) continue;
            await saveDraftChanges(scope, changed, removed);
            committed = next;
            report(true);
          } catch { report(false); }
        }
      } finally { writing = false; }
    },
  };
}

export function PhotoImportDashboard() {
  const user = useCurrentUser();
  const { projectId, dataset } = useClient({ apiVersion: clientApiVersion }).config();
  if (!user?.id) return <p role="status">正在确认登录账号…</p>;
  const scope = [projectId, dataset, user.id].join(".");
  return <PhotoImportQueue key={scope} scope={scope} />;
}

function PhotoImportQueue({ scope }: { scope: string }) {
  const client = useClient({ apiVersion: clientApiVersion }); const inputRef = useRef<HTMLInputElement>(null); const itemsRef = useRef<ImportItem[]>([]); const resumeSession = useRef<StoredImportSession | null>(null);
  const pause = useRef(false);
  const activeIds = useRef<string[]>([]);
  const pendingLocations = useRef(new Set<string>());
  const [suggestions, setSuggestions] = useState<SuggestionProgress>();
  const [startSuggestions] = useState(() => createImportSuggestions(
    (id, importBatch) => requestMapSuggestion(client, id, { importBatch }), setSuggestions,
  ));
  const [pausing, setPausing] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [batchId, setBatchId] = useState<string>(newImportId);
  const [resultBatch, setResultBatch] = useState<string>();
  const [options, setOptions] = useState<ImportOptions>(defaults);
  const [draftSaved, setDraftSaved] = useState<boolean>();
  const [sessionSaved, setSessionSaved] = useState(true);
  const [preparing, setPreparing] = useState("");
  const [places, setPlaces] = useState<Place[]>([]); const [albums, setAlbums] = useState<ImportAlbum[]>([]); const [placeTitle, setPlaceTitle] = useState(""); const [albumId, setAlbumId] = useState(""); const [spot, setSpot] = useState(""); const [generateStory, setGenerateStory] = useState(false); const [storyPrompt, setStoryPrompt] = useState(""); const [items, setItems] = useState<ImportItem[]>([]);
  const { replaceCurrent } = usePaneRouter();
  const [draftWriter] = useState(() => createDraftWriter(scope, setDraftSaved));
  const [draftReady, setDraftReady] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const pendingSection = useRef<HTMLElement>(null);
  const preparation = useRef<AbortController | null>(null);
  const [videoStatus, setVideoStatus] = useState("");
  const [coverBusy, setCoverBusy] = useState(false);
  useEffect(() => () => preparation.current?.abort(), []);
  const reading = useRef(false);
  const [transfers, setTransfers] = useState<ActiveTransfer[]>([]);
  const [isReading, setIsReading] = useState(false);
  const [resultAlbum, setResultAlbum] = useState<string>();
  const [albumLoadFailed, setAlbumLoadFailed] = useState(false);
  const [isDragging, setIsDragging] = useState(false); const [isLoadingPlaces, setIsLoadingPlaces] = useState(true); const [isLoadingAlbums, setIsLoadingAlbums] = useState(true); const [isImporting, setIsImporting] = useState(false); const [importProgress, setImportProgress] = useState<ImportProgress | null>(null); const [message, setMessage] = useState<string>(); const [error, setError] = useState<string>();

  useEffect(() => { let active = true; client.fetch<Place[]>(`*[_type == "place" && isVisible != false] | order(sortOrder asc, title asc) { _id, title }`).then((result) => { if (active) setPlaces(result); }).catch(() => { if (active) setError("无法读取地点列表，请刷新后重试。"); }).finally(() => { if (active) setIsLoadingPlaces(false); }); return () => { active = false; }; }, [client]);
  useEffect(() => { let active = true; loadAlbums(client).then((result) => {
    if (active) { setAlbums(result); setAlbumLoadFailed(false); }
  }).catch(() => { if (active) { setAlbumLoadFailed(true); setError("无法读取相册列表，请刷新后重试。"); } })
    .finally(() => { if (active) setIsLoadingAlbums(false); }); return () => { active = false; }; }, [client]);
  useEffect(() => {
    let active = true;
    const session = readImportSession(scope);
    void loadImportDraft(scope).then((stored) => {
      if (!active) return;
      const restored = stored.filter(pendingImport).map((item) => ({
        ...item, status: item.status === "uploading" ? "pending" as const : item.status,
        previewUrl: URL.createObjectURL(item.file),
      }));
      draftWriter.restore(stored, restored);
      setDraftSaved(true);
      if (!restored.length) {
        if (session?.active) setError("上次的本地文件未能恢复，请重新选择。已入库的照片会自动跳过。");
        return;
      }
      const order = new Map(session?.itemIds.map((key, index) => [key, index]));
      const sameBatch = !!session && restored.every(item => order.has(item.id));
      if (sameBatch) {
        restored.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
        setPlaceTitle(session.placeTitle ?? "");
        setSpot(session.spot ?? "");
        setAlbumId(session.albumId ?? "");
        setStoryPrompt(session.storyPrompt ?? "");
        setGenerateStory(session.generateStory === true);
        if (session.batchId) {
          setBatchId(session.batchId);
          setOptions(restoreOptions(session.options));
          if (session.options?.aiEnabled && session.options.suggestLocations) {
            pendingLocations.current = new Set(session.pendingLocations);
          }
          // Only continue a batch the editor explicitly started with the current
          // privacy controls. Unsubmitted drafts and legacy sessions stay idle.
          if (session.active && session.phase !== "complete") resumeSession.current = session;
        }
      }
      setInterrupted(true);
      setItems(restored);
      setMessage(`已从本机恢复 ${restored.length} 项。已入库照片会自动跳过。`);
    }).catch(() => { if (active) setDraftSaved(false); })
      .finally(() => { if (active) setDraftReady(true); });
    return () => { active = false; };
  }, [draftWriter, scope]);
  useEffect(() => {
    const changed = () => {
      setOnline(navigator.onLine !== false);
      if (navigator.onLine === false) pause.current = true;
    };
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    window.addEventListener("pageshow", changed);
    return () => {
      window.removeEventListener("online", changed);
      window.removeEventListener("offline", changed);
      window.removeEventListener("pageshow", changed);
      pause.current = true;
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    };
  }, []);
  useEffect(() => {
    itemsRef.current = items;
    if (draftReady) void draftWriter.save(items);
  }, [draftReady, draftWriter, items]);
  useEffect(() => {
    if (!draftReady || resumeSession.current) return;
    const previous = readImportSession(scope);
    if (!items.length && !previous) return;
    const data = importProgress ?? { total: items.length, processed: 0, imported: 0, skipped: 0,
      failed: 0, currentPercent: 0, phase: "preparing" as const };
    const session: StoredImportSession = {
      ...data, batchId, options, activeIds: activeIds.current, active: isImporting && !pausing && data.phase !== "complete",
      pendingLocations: [...pendingLocations.current],
      itemIds: items.map((item) => item.id), startedAt: previous?.batchId === batchId ? previous.startedAt : new Date().toISOString(),
      ...(items.length && { placeTitle, spot, albumId, generateStory, storyPrompt }),
    };
    setSessionSaved(writeImportSession(scope, session));
  }, [scope, draftReady, options, batchId, placeTitle, spot, albumId, storyPrompt, generateStory, isImporting, pausing, importProgress, items]);

  const queuedItems = items.filter(pendingImport);
  const pendingItems = queuedItems.filter((item) => item.status !== "uploading");
  const folder = queuedItems.find((item) => item.folder)?.folder;
  const queuedNames = new Set<string>();
  const conflictingNames = new Set<string>();
  for (const item of queuedItems) {
    const name = sourceName(item);
    if (!item.folder && (item.filenameInLibrary || queuedNames.has(name))) conflictingNames.add(name);
    queuedNames.add(name);
  }
  const folderBlocked = !!folder && (isLoadingAlbums || albumLoadFailed || !!folderIssue(folder, albums));
  const cannotImport = !online || isImporting || isReading || coverBusy || folderBlocked || !pendingItems.length;
  const visibleAlbums = albums.filter((album) => album.isVisible !== false && !album._id.startsWith("drafts."));
  const changeFolder = (plan: FolderPlan) => setItems((current) => current.map((item) =>
    item.folder && !item.documentId ? { ...item, folder: plan } : item));
  const failedItems = pendingItems.filter((item) => item.status === "error");
  const bytes = queuedItems.reduce((sum, item) => sum + item.file.size + (item.live?.video.size ?? 0), 0);
  const located = queuedItems.filter(item => normalizeLocation(item.manualLocation) || item.exif.location).length;
  const videoCount = queuedItems.filter(item => item.live).length;
  useEffect(() => {
    if (isImporting || importProgress?.phase !== "complete") return;
    const finished = items.filter(item => !pendingImport(item));
    if (finished.length) {
      finished.forEach(item => URL.revokeObjectURL(item.previewUrl));
      setItems(items.filter(pendingImport));
      if (finished.length === items.length) {
        setOptions(defaults);
        setGenerateStory(false);
        setStoryPrompt("");
        setPlaceTitle("");
        setSpot("");
        setAlbumId("");
      }
    }
  }, [items, isImporting, importProgress]);
  const addSelection = async (selection: Promise<ImportSelection>, videosOnly = false) => {
    if (!draftReady || reading.current || activeImportRun || coverBusy) { await selection.catch(() => undefined); return; }
    const controller = new AbortController();
    preparation.current = controller;
    reading.current = true;
    setIsReading(true);
    setError(undefined);
    try {
      const { files, folderName } = await selection;
      if (queuedItems.length && (folder || folderName)) throw new Error("请先完成或移除当前待导入照片，再添加新的批次。");
      const media = files.filter((file) => isLiveClip(file) || (!videosOnly &&
        (file.type.startsWith("image/") || /\.(jpe?g|png|webp|tiff?|heic)$/i.test(file.name))));
      if (!media.length) throw new Error(videosOnly ? "请选择用「存储为视频」导出的 MOV 或 MP4。" : "请选择图片或 MOV、MP4 实况视频。");
      const plan: FolderPlan | undefined = folderName ? { source: folderName, title: folderName.trim(), mode: "auto" } : undefined;
      if (plan) {
        setAlbums(await loadAlbums(client));
        setAlbumLoadFailed(false);
      }
      const matchedNames = plan ? [] : client.fetch<string[]>(
        `array::unique(*[_type == "photo" && sourceFilename in $names].sourceFilename)`,
        { names: [...new Set(media.map((file) => file.name))] }, { perspective: "published" },
      ).catch(() => {
        setError("暂时无法核对库内同名文件。仍可导入，保存时会按图片内容检查重复。");
        return [];
      });
      const { items: added, errors } = await prepareSelection(media, plan, controller.signal, setVideoStatus);
      const existingNames = new Set(await matchedNames);
      controller.signal.throwIfAborted();
      setMessage(undefined);
      setResultAlbum(undefined);
      setResultBatch(undefined);
      if (!queuedItems.length) {
        setInterrupted(false);
        pendingLocations.current.clear();
        setSuggestions(current => current?.done === current?.total ? undefined : current);
        setBatchId(newImportId());
      }
      setImportProgress(null);
      if (videosOnly && media.length < files.length) errors.push("已略过不支持的文件，请选择 MOV 或 MP4 视频。");
      if (errors.length) setError(errors.join(" "));
      const prepared = added.map((item) => ({ ...item, previewUrl: URL.createObjectURL(item.file),
        filenameInLibrary: existingNames.has(item.live?.sourceFilename ?? item.file.name) }));
      setDraftSaved(undefined);
      setItems((current) => [...current, ...prepared]);
    } catch (reason) {
      if (!controller.signal.aborted) setError(formatImportError(reason));
    } finally {
      preparation.current = null;
      reading.current = false;
      setIsReading(false);
      setVideoStatus("");
    }
  };
  const onFileInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length) void addSelection(Promise.resolve().then(() =>
      input === folderInput.current ? selectedFolder(files) : { files }), input === videoInput.current);
  };
  const updateCover = (item: ImportItem, cover: LiveCover) => {
    const previewUrl = URL.createObjectURL(cover.file);
    URL.revokeObjectURL(item.previewUrl);
    setItems((current) => current.map((row) => row.id === item.id && row.live ? {
      ...row, file: cover.file, dimensions: cover.dimensions, previewUrl,
      live: { ...row.live, time: cover.time },
    } : row));
  };
  const cancelFolder = () => {
    queuedItems.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    const removed = new Set(queuedItems.map((item) => item.id));
    setItems((current) => current.filter((item) => !removed.has(item.id)));
    setError(undefined);
  };
  const removeItem = (id: string) => { setItems((current) => { const item = current.find((candidate) => candidate.id === id); if (item) URL.revokeObjectURL(item.previewUrl); return current.filter((candidate) => candidate.id !== id); }); };
  const updateManualLocation = (id: string, value: string) => { setItems((current) => current.map((item) => item.id === id ? { ...item, manualLocation: value } : item)); };
  const ensurePlace = async () => { const title = placeTitle.trim(); if (!title) return undefined; const existing = places.find((place) => place.title === title); if (existing) return existing._id; const existingId = await client.fetch<string | null>(`*[_type == "place" && title == $title][0]._id`, { title }); if (existingId) return existingId; const created = await client.create({ _type: "place", title, slug: { _type: "slug", current: makeSlug(title) }, isVisible: true, sortOrder: 100 }); setPlaces((current) => [...current, { _id: created._id, title }].sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))); return created._id; };

  const importPhotos = async (mode: "all" | "failed" | "resume" = "all") => {
    if (!online || activeImportRun || reading.current || coverBusy || folderBlocked) return;
    const requested = new Set(resumeSession.current?.activeIds);
    const importCandidates = itemsRef.current.filter(item => pendingImport(item) &&
      (mode === "all" || (mode === "failed" ? item.status === "error" :
        requested.size ? requested.has(item.id) : item.status !== "error")));
    resumeSession.current = null;
    if (!importCandidates.length) { setError("请先拖入或选择照片。"); return; }
    const invalidLocation = importCandidates.find((item) => item.manualLocation?.trim() && !normalizeLocation(item.manualLocation));
    if (invalidLocation) {
      setError(`“${invalidLocation.title}”的地图坐标格式不正确，请输入“纬度, 经度”，例如 22.37250, 114.37524。`);
      return;
    }
    activeImportRun = true;
    activeIds.current = importCandidates.map(item => item.id);
    pause.current = false;
    setPausing(false);
    setInterrupted(false);
    const initialProgress: ImportProgress = { total: importCandidates.length, processed: 0,
      imported: 0, skipped: 0, failed: 0, currentPercent: 0, phase: "preparing" };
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
      const files = importCandidates.map((item) => item.file);
      // Remux one clip at a time to keep iPhone memory bounded. A failed
      // remux can never fall back to sending the original audio.
      const clips = new Map<string, File>();
      const clipFailures = new Map<string, unknown>();
      for (const item of importCandidates) {
        if (pause.current) break;
        if (!item.live) continue;
        let video = item.live.video;
        if (!options.audio && item.live.hasAudio !== false) {
          setPreparing("正在移除原声 · " + item.live.sourceFilename);
          try {
            const { removeLiveAudio } = await import("./liveVideo");
            video = await removeLiveAudio(video, new AbortController().signal);
          } catch (reason) {
            clipFailures.set(item.id, reason);
            continue;
          }
        }
        clips.set(item.id, video);
      }
      setPreparing("");
      if (pause.current) {
        setInterrupted(true);
        setMessage("本批已暂停，未完成的项目仍在本机队列中。");
        setImportProgress(null);
        return;
      }
      const videos = Array.from(clips.values());
      const [placeId, importIndex] = await Promise.all([
        ensurePlace(), readImportIndex(client, files, plan ? destinationId : "", videos),
      ]);
      const resolveAsset = batchAssets(files, importIndex.assets);
      const resolveVideo = batchAssets(videos, importIndex.videos ?? []);
      const albumPhotos = new Map(importIndex.assets.map((asset) => [asset._id, asset.albumPhotoId]));
      let importedCount = initialProgress.imported;
      let skippedCount = initialProgress.skipped;
      let failedCount = initialProgress.failed;
      setImportProgress((current) => current ? { ...current, phase: "uploading" } : current);
      const updateTransfer = (index: number, patch: Partial<ActiveTransfer>) => {
        setTransfers((current) => current.map((row) => row.index === index ? { ...row, ...patch } : row));
      };
      const queue = readyUploads(importCandidates.length, () => pause.current, async (index, signal) => {
        const item = importCandidates[index];
        const position = initialProgress.processed + index + 1;
        setTransfers((current) => [...current, { name: sourceName(item), index: position, percent: 0, stage: "upload" }]);
        setItems((current) => current.map((candidate) => candidate.id === item.id ? { ...candidate, status: "uploading", error: undefined } : candidate));
        if (clipFailures.has(item.id)) throw clipFailures.get(item.id);
        const clip = clips.get(item.id);
        if (item.live && !clip) throw new Error("实况视频尚未处理，请重试。");
        const videoShare = clip ? clip.size / (clip.size + item.file.size) : 0;
        const videoAsset = clip ? await resolveVideo(clip, () =>
          uploadAsset(client, "file", clip, (percent) => updateTransfer(position, { percent: percent * videoShare }), signal)) : undefined;
        const asset = await resolveAsset(item.file, () =>
          uploadAsset(client, "image", item.file, (percent) =>
            updateTransfer(position, { percent: 100 * videoShare + percent * (1 - videoShare) }), signal));
        if (signal.aborted) throw new Error("已停止本次上传。");
        const albumPhotoId = !clip && albumPhotos.get(asset._id);
        if (albumPhotoId && albumPhotoId !== item.id) return { index, status: "skipped" };
        // Queues saved before the calendar-date fix may include a UTC-converted date.
        const exif = item.exif.date && !item.exif.cameraDateRead ? await readExif(item.file) : item.exif;
        updateTransfer(position, { percent: 100, stage: "ready" });
        return { index, status: "uploaded", asset, videoId: videoAsset?._id,
          date: exif.date ?? item.exif.date, capturedLocal: exif.capturedLocal };
      });
      const finish = (index: number, outcome: "imported" | "skipped" | "error", id?: string, error?: string) => {
        const itemId = importCandidates[index].id;
        if (outcome === "imported") {
          importedCount++;
          if (id && needsLocationSuggestion(options, importCandidates[index])) pendingLocations.current.add(id);
        }
        if (outcome === "skipped") skippedCount++;
        if (outcome === "error") failedCount++;
        setItems((current) => current.map((item) => item.id === itemId ? { ...item, status: outcome, documentId: id, error } : item));
        const field = outcome === "error" ? "failed" : outcome;
        setImportProgress((current) => current ? { ...current, processed: current.processed + 1, [field]: current[field] + 1 } : current);
        setTransfers((current) => current.filter((row) => row.index !== initialProgress.processed + index + 1));
      };
      const bindCreatedAlbum = (count: number) => {
        if (!albumToCreate || !plan || !count) return;
        const album = { ...albumToCreate, count };
        setAlbums((current) => [...current.filter((row) => row._id !== album._id), album]);
        changeFolder({ ...plan, mode: "merge", albumId: destinationId, title: destinationTitle });
        albumToCreate = undefined;
      };
      const saveRecords = async (records: ReadyRecord[]): Promise<void> => {
        try {
          const results = await writeReadyRecords(client, records, !!plan, albumToCreate);
          bindCreatedAlbum(results.filter((row) => row.status === "saved").length);
          for (const row of results) {
            if (plan) albumPhotos.set(row.asset, row.id);
            finish(row.index, row.status === "saved" ? "imported" : "skipped", row.status === "saved" ? row.id : undefined);
          }
        } catch (reason) {
          // Isolate a rejected record. The same document IDs are used on every attempt.
          if (records.length > 1) {
            for (const record of records) await saveRecords([record]);
            return;
          }
          const record = records[0];
          // writeReadyRecords recovers asset-based live IDs. Older still imports
          // can also have a queue ID as their document ID.
          const stored = record.photo.liveVideo ? undefined : await client.getDocument<{
            image?: { asset?: { _ref?: string } }; liveVideo?: { asset?: { _ref?: string } }; album?: { _ref?: string }
          }>(record.photo._id).catch(() => undefined);
          if (stored && !stored.liveVideo?.asset?._ref && (stored.album?._ref ?? "") === destinationId && stored.image?.asset?._ref === record.photo.image.asset._ref) {
            bindCreatedAlbum(1);
            if (plan) albumPhotos.set(record.photo.image.asset._ref, record.photo._id);
            finish(record.index, "imported", record.photo._id);
            return;
          }
          if (albumToCreate && plan) {
            const fresh = await loadAlbums(client);
            setAlbums(fresh);
            if (folderIssue(plan, fresh)) throw new Error("同名相册刚刚被创建，请选择相册后再继续导入。");
          }
          finish(record.index, "error", undefined, "建立照片记录失败。" + formatImportError(reason));
        }
      };
      for await (const group of queue) {
        const records: ReadyRecord[] = [];
        for (const result of group) {
          if (result.status === "skipped") { finish(result.index, "skipped"); continue; }
          if (result.status === "error") { finish(result.index, "error", undefined, "上传失败。" + formatImportError(result.error)); continue; }
          const item = importCandidates[result.index];
          updateTransfer(initialProgress.processed + result.index + 1, { stage: "save" });
          const uploadResult = result.asset;
          const dimensions = uploadResult.metadata?.dimensions;
          const manualCoordinates = normalizeLocation(item.manualLocation)?.split(",").map(Number);
          const geo = manualCoordinates?.length === 2
            ? { latitude: manualCoordinates[0], longitude: manualCoordinates[1], source: "manual", visibility: options.visibility }
            : item.exif.latitude != null && item.exif.longitude != null
              ? { latitude: item.exif.latitude, longitude: item.exif.longitude, source: "exif", visibility: options.visibility }
              : { visibility: options.visibility };
          const width = dimensions?.width || item.dimensions?.width;
          const height = dimensions?.height || item.dimensions?.height;
          const photo = {
            _id: /^[a-zA-Z0-9_-]{1,128}$/.test(item.id) ? item.id : newImportId(),
            _type: "photo" as const,
            title: item.exif.description || item.title,
            slug: { _type: "slug", current: item.slug },
            image: { _type: "image", asset: { _type: "reference", _ref: uploadResult._id } },
            ...(result.videoId ? { liveVideo: { _type: "file" as const, asset: { _type: "reference" as const, _ref: result.videoId } } } : {}),
            altText: item.exif.description || item.title,
            ...(destinationId ? { album: { _type: "reference", _ref: destinationId } } : {}),
            ...(placeId ? { place: { _type: "reference", _ref: placeId } } : {}),
            ...(spot.trim() ? { spot: spot.trim() } : {}),
            ...importSettings(options, batchId, generateStory, storyPrompt),
            sortOrder: importIndex.lastSortOrder + result.index + 1,
            isHero: false, isFeatured: false,
            sourceFilename: sourceName(item),
            ...(result.date ? { date: result.date } : {}),
            ...(result.capturedLocal ? { capturedLocal: result.capturedLocal } : {}),
            geo,
            ...(item.exif.camera ? { camera: item.exif.camera } : {}),
            ...(item.exif.lens ? { lens: item.exif.lens } : {}),
            ...(item.exif.aperture ? { aperture: item.exif.aperture } : {}),
            ...(item.exif.shutter ? { shutter: item.exif.shutter } : {}),
            ...(item.exif.iso ? { iso: item.exif.iso } : {}),
            ...(item.exif.focalLength ? { focalLength: item.exif.focalLength } : {}),
            ...(width && height ? { dimensions: { _type: "object", width, height } } : {}),
          };
          records.push({ index: result.index, photo, alternateSlug: `${item.slug}-${item.folder ? item.id : hashString(`${item.file.name}-${item.file.lastModified}`)}` });
        }
        if (records.length) await saveRecords(records);
      }
      if (failedCount) setError(failedCount + " 张照片导入失败，请查看照片下方的原因后重试。");
      if (importedCount || skippedCount) {
        const skipped = skippedCount ? "，跳过 " + skippedCount + " 张重复照片" : "";
        if (plan) setResultAlbum(destinationId);
        const imported = plan ? `已将 ${importedCount} 张照片加入《${destinationTitle}》` : `已导入 ${importedCount} 张照片`;
        if (importedCount) setResultBatch(batchId);
        setMessage(imported + skipped + "。" + (importedCount ? (options.isHidden ? "已从网站隐藏。" : "已允许网站展示。") +
          (options.aiEnabled ? "AI 在后台处理，生成的手记会留在草稿中。" : "本次没有发送给 AI。") : ""));
      }
      if (pause.current && importedCount + failedCount + skippedCount < importCandidates.length) {
        setInterrupted(true);
        setMessage(`本批已暂停，已入库 ${importedCount} 张。继续时只处理未完成的项目。`);
      } else {
        // Include any GPS references uploaded later in this batch, including
        // after pause/resume. Never reuse a previous batch's opt-in.
        if (options.aiEnabled && options.suggestLocations) startSuggestions(pendingLocations.current, batchId);
        pendingLocations.current.clear();
      }
      setImportProgress((current) => current ? { ...current, current: undefined, currentPercent: 0, phase: "complete" } : current);
    } catch (reason) { setInterrupted(true); setError(formatImportError(reason)); setImportProgress((current) => current ? { ...current, current: undefined, currentPercent: 0, phase: "complete" } : current); } finally {
      setPreparing("");
      setTransfers([]);
      setItems((current) => current.map((item) => item.status === "uploading" && !item.documentId ? { ...item, status: "pending" } : item));
      activeImportRun = false;
      setIsImporting(false);
    }
  };
  const importPhotosRef = useRef(importPhotos);
  importPhotosRef.current = importPhotos;
  useEffect(() => {
    const session = resumeSession.current;
    if (!session || !draftReady || isImporting || activeImportRun || folderBlocked || !online) return;
    const requested = new Set(session.activeIds);
    const waiting = items.some(item => pendingImport(item) && (requested.size ? requested.has(item.id) : item.status !== "error"));
    if (waiting) void importPhotosRef.current("resume");
    else resumeSession.current = null;
  }, [items, isImporting, draftReady, folderBlocked, online]);

  const selectionDisabled = !draftReady || isImporting || isReading || coverBusy;
  const selectStyle = {
    minHeight: 44, borderRadius: 7, border: "1px solid var(--gi-line, #cbd5e1)", background: "var(--gi-paper, #fff)",
    color: "var(--gi-text, #334155)", padding: "0 12px", fontSize: 14, fontWeight: 600,
    cursor: selectionDisabled ? "default" : "pointer", opacity: selectionDisabled ? 0.6 : 1,
  };
  return <main className="gallery-import-panel" style={{ maxWidth: 980, padding: "clamp(12px, 4vw, 24px)", color: "var(--gi-text, #1f2937)" }}>
    <header style={{ marginBottom: 24 }}><p style={{ margin: "0 0 6px", color: "var(--gi-muted, #6b7280)", fontSize: 13, fontWeight: 600 }}>照片库</p><h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.2 }}>导入照片</h1><p style={{ margin: "10px 0 0", color: "var(--gi-muted, #4b5563)", lineHeight: 1.5 }}>导入前可核对拍摄信息、公开范围和实况封面。导入后可按批次查看、筛选和整理。</p></header>
    <section style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16, marginBottom: 24 }}>
      <input ref={inputRef} type="file" accept="image/*" multiple onChange={onFileInput} hidden />
      <input ref={videoInput} type="file" accept="video/*" multiple onChange={onFileInput} hidden />
      <input ref={(node) => { folderInput.current = node; node?.setAttribute("webkitdirectory", ""); }}
        type="file" multiple onChange={onFileInput} hidden />
      <div onDragOver={(event) => { event.preventDefault(); if (!isImporting) setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(event) => {
          event.preventDefault(); setIsDragging(false);
          if (draftReady && !reading.current && !activeImportRun) void addSelection(droppedPhotos(event.dataTransfer));
        }}
        style={{ minWidth: 0, padding: 16, border: `2px dashed ${isDragging ? "#2563eb" : "var(--gi-line, #cbd5e1)"}`, borderRadius: 10, textAlign: "center", background: isDragging ? "var(--gi-tint, #eff6ff)" : "var(--gi-surface, #f8fafc)" }}>
        <strong role="status" style={{ overflowWrap: "anywhere" }}>{videoStatus || (isReading ? "正在读取照片…" : "拖入照片、实况视频或一个相册文件夹")}</strong>
        {videoStatus && <button type="button" style={{ ...selectStyle, marginLeft: 8, opacity: 1, cursor: "pointer" }}
          onClick={() => preparation.current?.abort()}>取消本次选择</button>}
        <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 8, margin: "14px 0" }}>
          <button type="button" style={selectStyle} disabled={selectionDisabled} onClick={() => inputRef.current?.click()}>选择照片</button>
          <button type="button" style={{ ...selectStyle, color: "var(--gi-link, #1d4ed8)", borderColor: "#93b4f4" }}
            disabled={selectionDisabled} onClick={() => videoInput.current?.click()}>选择实况视频</button>
          <button type="button" style={selectStyle} disabled={selectionDisabled} onClick={() => folderInput.current?.click()}>选择文件夹</button>
        </div>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.65, color: "var(--gi-muted, #475569)" }}>
          iPhone 实况照片请先点「…」→「存储为视频」，再选择生成的视频。导入前可调整封面。
          <br />MOV 或 MP4，每段最多 15 秒、64 MB。默认移除原声。
        </p>
        <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--gi-muted, #64748b)" }}>文件夹名将用作相册名，子文件夹里的照片和实况视频也会一起导入。</p>
      </div>
      {!isReading && !isImporting && queuedItems.some(item => item.live) &&
        <button type="button" style={{ ...selectStyle, color: "var(--gi-link, #1d4ed8)", background: "var(--gi-tint, #eff6ff)", borderColor: "#bfdbfe" }}
          onClick={() => pendingSection.current?.scrollIntoView({ block: "start" })}>
          已生成实况封面，查看待导入照片（{queuedItems.length}）
        </button>}
    {error ? <div role="alert" style={{ overflowWrap: "anywhere", border: "1px solid #f2b8b5", background: "var(--gi-danger, #fff5f5)", borderRadius: 7, padding: 12, color: "var(--gi-error, #a5281b)", marginBottom: 16 }}>{error}</div> : null}{message ? <div style={{ border: "1px solid #b7dfc5", background: "var(--gi-done, #f1fbf4)", borderRadius: 7, padding: 12, color: "var(--gi-success, #136c3a)", marginBottom: 16 }} role="status">{message} {resultBatch && <button type="button" onClick={() =>
      replaceCurrent({ id: "photos.all", params: { batch: resultBatch } })
    }>查看本批照片</button>} {resultAlbum && <button type="button" onClick={() =>
      replaceCurrent({ id: "photos.all", params: { album: resultAlbum } })
    }>查看相册</button>}</div> : null}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14, padding: 16, border: "1px solid var(--gi-line, #e2e8f0)", borderRadius: 10, background: "var(--gi-surface, #f8fafc)" }}><div><strong style={{ display: "block", fontSize: 16 }}>本批次信息</strong><span style={{ display: "block", marginTop: 5, color: "var(--gi-muted, #64748b)", fontSize: 13, lineHeight: 1.5 }}>相册用于归档照片；未选择相册时会保留在「全部照片」。地点用于照片库筛选。可在下方选择是否允许将地点提供给模型。</span></div>{!folder && <label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>相册（可选）</span><select value={albumId} onChange={(event) => setAlbumId(event.target.value)} disabled={isImporting || isLoadingAlbums} style={{ minHeight: 44, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 6, padding: "0 12px", minWidth: 0, fontSize: 16, background: "var(--gi-paper, #fff)" }}><option value="">不指定相册（全部照片）</option>{visibleAlbums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}</select>{!isLoadingAlbums && !visibleAlbums.length ? <span style={{ color: "var(--gi-muted, #64748b)", fontSize: 12, fontWeight: 400 }}>还没有可选相册，请先在「照片库 → 相册」中创建。</span> : null}</label>}<label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>地点标签（可选）</span><input list="photo-place-options" value={placeTitle} onChange={(event) => setPlaceTitle(event.target.value)} disabled={isImporting || isLoadingPlaces} placeholder="例如：麦理浩径" style={{ minHeight: 44, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 6, padding: "0 12px", minWidth: 0, fontSize: 16, background: "var(--gi-paper, #fff)" }} /><datalist id="photo-place-options">{places.map((place) => <option key={place._id} value={place.title} />)}</datalist></label><label style={{ display: "grid", gap: 7, maxWidth: 520, fontWeight: 600 }}><span>具体拍摄点（可选）</span><input value={spot} onChange={(event) => setSpot(event.target.value)} disabled={isImporting} placeholder="例如：破边洲" style={{ minHeight: 44, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 6, padding: "0 12px", minWidth: 0, fontSize: 16, background: "var(--gi-paper, #fff)" }} /></label></div>
      <ImportPrivacy options={options} setOptions={setOptions} disabled={selectionDisabled} videoCount={videoCount}
        generateStory={generateStory} setGenerateStory={setGenerateStory} prompt={storyPrompt} setPrompt={setStoryPrompt} />
      {queuedItems.some(item => !item.exif.location && !item.manualLocation) && (
        <small style={{ color: "var(--gi-muted)" }}>
          {options.aiEnabled && options.suggestLocations
            ? "没有 GPS 也可以留空。整批入库后会尝试定位，请到「地图 → 照片地图 → 待确认」核对建议。"
            : "没有 GPS 也可以留空。导入后到「地图 → 照片地图」，搜索地名或点地图，即可为一张或多张照片补位置。"}
          {options.isHidden && "本批照片默认隐藏，请在地图里勾选「包含隐藏照片」。"}
        </small>
      )}
      {folder && <FolderAlbumPreview plan={folder} albums={albums} count={queuedItems.length} busy={isImporting || coverBusy}
        loading={isLoadingAlbums} onChange={changeFolder} onCancel={cancelFolder} />}
    </section>
    {!online && <p role="alert">网络已断开，恢复连接后可继续导入。</p>}
    {importProgress && <ImportProgressPanel progress={importProgress} transfers={transfers} />}
    {suggestions && <section role="status" aria-label="定位建议进度" style={{ marginBottom: 16 }}>
      <strong>定位建议 · 已处理 {suggestions.done} / {suggestions.total} 张</strong>
      <div>
        {suggestions.complete} 张待确认
        {suggestions.unavailable > 0 && ` · ${suggestions.unavailable} 张线索不足`}
        {suggestions.error > 0 && ` · ${suggestions.error} 张生成失败`}
      </div>
      {suggestions.done < suggestions.total && <small>正在识别，请保持本页打开。照片已入库，可以继续导入。</small>}
      {suggestions.done === suggestions.total && <small>前往「地图 → 照片地图」查看、微调或重试。隐藏照片需勾选「包含隐藏照片」。</small>}
    </section>}
    {preparing && <p role="status">{preparing}</p>}
    {!!queuedItems.length && (
      <section aria-label="导入前检查">
        <strong>{(bytes / 1048576).toFixed(1)} MB · {located} 张有坐标 · {queuedItems.filter(item => !item.exif.date).length} 张缺拍摄日期</strong>
        <p role="status" style={{fontSize: 14, lineHeight: 1.6}}>
          {draftSaved === false || !sessionSaved ? "本机储存不可用或空间不足，关闭页面可能丢失队列。请保持本页打开并分批导入。"
            : draftSaved === undefined ? "本机队列保存中…" : "待导入文件保存在本机浏览器。请保持页面打开，若中断可重新进入本页恢复未完成项。"}
          {videoCount > 0 && " 切到后台时 iPhone 可能暂停传输。"}
        </p>
        <div className="queue-actions">
          {isImporting && <button type="button" disabled={pausing} onClick={() => { pause.current = true; setPausing(true); }}>
            {pausing ? "正在等待已开始的上传结束…" : "暂停导入"}
          </button>}
          {!isImporting && failedItems.length > 0 &&
            <button type="button" disabled={cannotImport} onClick={() => void importPhotos("failed")}>只重试失败的 {failedItems.length} 项</button>}
          {!isImporting && <button type="button" disabled={selectionDisabled} onClick={() => {
            if (window.confirm("清空本机待导入队列？已入库的照片和本机原文件不会受影响。")) {
              cancelFolder();
              setImportProgress(null);
              setMessage(undefined);
              setOptions(defaults);
              setGenerateStory(false);
              setStoryPrompt("");
              setSpot("");
              setPlaceTitle("");
              setAlbumId("");
            }
          }}>清空本机队列</button>}
        </div>
      </section>
    )}
    {conflictingNames.size > 0 && !isImporting && <section aria-label="同名文件" style={{ marginBottom: 16 }}>
      <strong>同名文件</strong>
      <p>{Array.from(conflictingNames).join("、")}</p>
      <p>内容不同的照片会分别保留，内容相同的会自动跳过。可在下方移除不需要的照片。</p>
    </section>}
     {queuedItems.length ? <section ref={pendingSection} style={{ scrollMarginTop: 12 }}><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 10 }}><h2 style={{ margin: 0, fontSize: 18 }}>待处理照片（{queuedItems.length}）</h2><button type="button" onClick={() => void importPhotos()} disabled={cannotImport} style={{ minHeight: 44, border: 0, borderRadius: 6, padding: "0 16px", background: cannotImport ? "var(--gi-line, #cbd5e1)" : "#1d4ed8", color: "#fff", fontWeight: 700, cursor: cannotImport ? "default" : "pointer" }}>{isImporting ? "正在导入…" : `${interrupted ? "继续导入" : "导入"} ${pendingItems.length} 张照片`}</button></div><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 100%), 1fr))", gap: 14 }}>{queuedItems.map((item) => <article key={item.id} style={{ display: "grid", alignContent: "start", gap: 10, border: "1px solid var(--gi-line, #e5e7eb)", borderRadius: 8, padding: 10, minWidth: 0 }}><div style={{ position: "relative", overflow: "hidden", borderRadius: 5, background: "var(--gi-surface, #eef2f5)" }}><img loading="lazy" decoding="async" src={item.previewUrl} alt="" style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "contain", background: "var(--gi-surface, #eef2f5)" }} /><span style={{ position: "absolute", top: 7, left: 7, padding: "4px 7px", borderRadius: 5, background: "rgba(15, 23, 42, .78)", color: "#fff", fontSize: 11, fontWeight: 700 }}>{item.live && "实况 · "}{orientationLabel(item.dimensions)}</span></div>
       {item.live && <LiveCoverPicker muted={!options.audio} video={item.live.video} time={item.live.time} duration={item.live.duration}
         disabled={isImporting || isReading || coverBusy} onBusy={setCoverBusy} onChange={(cover) => updateCover(item, cover)} />}
       <div style={{ minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</strong><span style={{ display: "block", marginTop: 4, color: "var(--gi-muted, #64748b)", fontSize: 13, lineHeight: 1.45 }}>{[item.exif.date, item.manualLocation ? `手动 GPS ${item.manualLocation}` : item.exif.location ? `GPS ${item.exif.location}` : "未读取到 GPS", item.exif.camera, item.exif.lens, item.exif.iso ? `ISO ${item.exif.iso}` : undefined].filter(Boolean).join(" · ") || "未读取到 EXIF，可导入后手动补充"}</span><label style={{ display: "grid", gap: 4, marginTop: 8 }}><span style={{ color: "var(--gi-muted, #475569)", fontSize: 12, fontWeight: 600 }}>地图坐标（可选）</span><input value={item.manualLocation ?? ""} onChange={(event) => updateManualLocation(item.id, event.target.value)} disabled={isImporting || !!item.documentId || (item.status !== "pending" && item.status !== "error")} placeholder={item.exif.location ?? "纬度, 经度，例如 22.37250, 114.37524"} aria-label={`${item.title} 的地图坐标`} style={{ minWidth: 0, minHeight: 38, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 5, padding: "0 9px", fontSize: 12, background: "var(--gi-paper, #fff)" }} /></label><small style={{ display: "block", marginTop: 6 }}>{mapPreview(options.visibility,
         normalizeLocation(item.manualLocation)?.split(",").map(Number)[0] ?? item.exif.latitude,
         normalizeLocation(item.manualLocation)?.split(",").map(Number)[1] ?? item.exif.longitude)}</small>{item.error ? <span style={{ display: "block", marginTop: 4, color: "var(--gi-error, #a5281b)", fontSize: 12 }}>{item.error}</span> : null}</div><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><span style={{ color: item.status === "error" ? "var(--gi-error, #a5281b)" : ["complete", "imported"].includes(item.status) ? "var(--gi-success, #136c3a)" : "var(--gi-muted, #64748b)", fontSize: 13 }}>{statusLabel(item.status)}</span>{!item.documentId && (item.status === "pending" || item.status === "error") ? <button type="button" disabled={selectionDisabled} onClick={() => removeItem(item.id)} aria-label={`移除 ${item.title}`} style={{ minWidth: 44, minHeight: 44, border: 0, background: "transparent", color: "var(--gi-muted, #64748b)", cursor: "pointer" }}>移除</button> : null}</div></article>)}</div></section> : null}
  </main>;
}
