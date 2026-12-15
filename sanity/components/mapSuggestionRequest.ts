import type { SanityClient } from "sanity";
import { photoCoordinate, validCoordinate } from "../../src/lib/photoMetadata.mjs";
import type { PositionedPhoto } from "./photoMapPosition.ts";

export type MapCandidate = PositionedPhoto & {
  assetId?: string; aiEnabled?: boolean; date?: string; capturedLocal?: string; importBatch?: string;
};
export type SuggestedPoint = {
  latitude: number; longitude: number; confidence: "high" | "medium" | "low";
  capturedAt: string; referenceId: string; referenceCount: number;
};
export type MapSuggestion = {
  _id: string; _rev: string; _updatedAt: string; runId: string;
  photoId: string; assetId: string; date?: string; capturedLocal?: string;
  status: "queued" | "processing" | "complete" | "unavailable" | "dismissed" | "accepted" | "error";
  reason?: string; suggestion?: SuggestedPoint;
};

type Outcome = { status: "complete" | "unavailable" | "error"; reason?: string };
const jobType = "photoLocationRequest";
const prefix = "drafts.ai-map-";
const privateJobs = `_type == "${jobType}" && _id in path("drafts.**")`;
const fields = "{_id,_rev,_updatedAt,runId,photoId,assetId,date,capturedLocal,status,reason,suggestion}";
const active = (job: MapSuggestion) => ["queued", "processing"].includes(job.status)
  && Date.now() - Date.parse(job._updatedAt) < 180_000;
const phase = (job: MapSuggestion) => job.status === "queued" ? 0 : job.status === "processing" ? 1 : 2;

export function matchingSuggestion(photo: MapCandidate, task?: MapSuggestion) {
  if (!task || task._id !== prefix + photo._id || task.photoId !== photo._id ||
    photo.aiEnabled === false || photoCoordinate(photo) || !photo.assetId || task.assetId !== photo.assetId ||
    (photo.date ?? "") !== (task.date ?? "") || (photo.capturedLocal ?? "") !== (task.capturedLocal ?? "")) return;
  if (task.status === "complete") {
    const point = task.suggestion;
    if (!point || !validCoordinate(point.latitude, point.longitude) || !["low", "medium", "high"].includes(point.confidence)) return;
  }
  return task;
}

export async function readMapSuggestions(client: SanityClient, signal?: AbortSignal) {
  const rows = await client.fetch<MapSuggestion[]>(
    `*[${privateJobs} && !(status in ["dismissed", "accepted"])]${fields}`,
    {}, { perspective: "raw", useCdn: false, ...(signal && { signal }) },
  );
  return new Map(rows.filter(job => job._id === prefix + job.photoId && job._rev && job.runId).map(job => [job.photoId, job]));
}

// The result of a local generation, a live mutation and a full query can arrive
// in any order. Keep decisions and superseded run IDs for this pane's lifetime.
export function watchMapSuggestions(
  client: SanityClient, publish: (tasks: Map<string, MapSuggestion>) => void, warn: (message: string) => void,
) {
  let tasks = new Map<string, MapSuggestion>();
  const retired = new Set<string>();
  let stopped = false;
  let connected = false;
  let failed = false;
  let pending: AbortController | undefined;
  function merge(changes: Map<string, MapSuggestion | undefined>, snapshot?: Map<string, MapSuggestion>) {
    if (stopped) return;
    let next = tasks;
    for (const [id, task] of changes) {
      const old = tasks.get(id);
      // Preserve changes made since this query started, including removals.
      if (snapshot && old !== snapshot.get(id)) continue;
      const removed = !task || task.status === "accepted" || task.status === "dismissed";
      if (task) {
        if (retired.has(task.runId)) continue;
        if (removed) retired.add(task.runId);
        if (old && old.runId !== task.runId && (removed || Date.parse(old._updatedAt) > Date.parse(task._updatedAt))) continue;
        if (!removed && old?.runId === task.runId && (old._rev === task._rev || phase(task) < phase(old))) continue;
      }
      if (removed && !old) continue;
      if (old && (removed || old.runId !== task?.runId)) retired.add(old.runId);
      if (next === tasks) next = new Map(tasks);
      if (removed) next.delete(id);
      else next.set(id, task);
    }
    if (tasks !== next) {
      tasks = next;
      publish(tasks);
    }
  }
  function receive(task: MapSuggestion) {
    merge(new Map([[task.photoId, task]]));
  }
  async function reload() {
    if (stopped) return;
    pending?.abort();
    const request = new AbortController();
    pending = request;
    const before = tasks;
    try {
      const rows = await readMapSuggestions(client, AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]));
      if (request.signal.aborted) return;
      const changes = new Map<string, MapSuggestion | undefined>(rows);
      for (const id of before.keys()) if (!rows.has(id)) changes.set(id, undefined);
      merge(changes, before);
      failed = false;
      warn("");
    } catch {
      if (!request.signal.aborted) {
        failed = true;
        warn("建议暂时无法读取，仍可手动选点。");
      }
    } finally {
      if (pending === request) pending = undefined;
    }
  }
  const disconnected = () => { connected = false; };
  let subscription: { unsubscribe(): void } | undefined;
  try {
    subscription = client.listen<MapSuggestion>(`*[${privateJobs}]`, {}, {
      includeAllVersions: true, includeResult: true, includeMutations: false,
      visibility: "query", events: ["mutation", "welcome", "reconnect"],
    }).subscribe({
      next(event) {
        if (stopped) return;
        if (event.type === "reconnect") disconnected();
        if (event.type === "welcome") {
          connected = true;
          void reload();
        }
        if (event.type !== "mutation" || !event.documentId.startsWith(prefix)) return;
        const task = event.result;
        if (event.transition === "disappear") {
          const id = event.documentId.slice(prefix.length);
          if (!event.previousRev || tasks.get(id)?._rev === event.previousRev) merge(new Map([[id, undefined]]));
        } else if (task && task._id === event.documentId && task._id === prefix + task.photoId && task._rev && task.runId) {
          receive(task);
        }
      },
      error: disconnected, complete: disconnected,
    });
  } catch { disconnected(); }
  if (!connected) void reload();
  // Query while offline from the event stream, including an initially empty
  // queue. A healthy stream needs no repeated catalogue reads.
  const resume = () => { if (!document.hidden) void reload(); };
  const timer = window.setInterval(() => { if ((!connected || failed) && !pending) resume(); }, 5000);
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  return {
    receive, reload,
    close() {
      stopped = true;
      pending?.abort();
      subscription?.unsubscribe();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    },
  };
}

export async function dismissMapSuggestion(client: SanityClient, task: MapSuggestion) {
  if (task._id !== prefix + task.photoId || !task._rev) throw Error("建议与照片不匹配。");
  await client.patch(task._id).ifRevisionId(task._rev).set({ status: "dismissed" })
    .unset(["suggestion", "reason"]).commit({ returnDocuments: false });
}

export async function requestMapSuggestion(
  client: SanityClient, photoId: string, { refresh = false, importBatch, onTask }: {
    refresh?: boolean; importBatch?: string; onTask?: (job: MapSuggestion) => void;
  } = {},
): Promise<Outcome> {
  const failed = { status: "error" as const, reason: "位置建议生成失败，请稍后重试。" };
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,112}$/.test(photoId) || /^(drafts|versions)\.|\.\.|\.$/.test(photoId)) return failed;
  const id = prefix + photoId;
  const signal = AbortSignal.timeout(75_000);
  const options = { perspective: "raw" as const, useCdn: false, signal };
  const readJob = () => client.fetch<MapSuggestion | null>(
    `*[_type == "${jobType}" && _id == $id][0]${fields}`, { id }, options);
  try {
    const [rows, job] = await Promise.all([
      client.fetch<MapCandidate[]>(
        '*[_type=="photo" && _id in [$photoId, "drafts." + $photoId]]{_id,geo,location,aiEnabled,date,capturedLocal,importBatch,"assetId":image.asset._ref}',
        { photoId }, options),
      readJob(),
    ]);
    const photo = rows.find(row => row._id === photoId);
    if (!photo?.assetId || (importBatch !== undefined && (!importBatch || photo.importBatch !== importBatch || photo.aiEnabled !== true)) ||
      rows.some(row => row.aiEnabled === false || photoCoordinate(row) ||
      row.assetId !== photo.assetId || row.date !== photo.date || row.capturedLocal !== photo.capturedLocal)) {
      return { status: "unavailable", reason: "请检查照片是否已定位、允许 AI 处理及草稿是否一致。" };
    }
    if (job && (job.photoId !== photoId || !job._rev)) return failed;
    if (job && active(job)) return { status: "error", reason: "该照片正在处理，请稍后刷新。" };
    if (!refresh && job && matchingSuggestion(photo, job)) {
      if (job.status === "complete" || job.status === "dismissed" || job.status === "accepted") {
        onTask?.(job);
        return { status: job.status === "complete" ? "complete" : "unavailable" };
      }
    }
    const service = await fetch("/api/photo-ai", { method: "HEAD", redirect: "error", cache: "no-store", signal });
    if (service.status !== 204) return { status: "error", reason: "当前后台未接通 AI 服务。" };
    const runId = crypto.randomUUID();
    const values = {
      photoId, assetId: photo.assetId, date: photo.date ?? null, capturedLocal: photo.capturedLocal ?? null,
      runId, status: "queued",
    };
    if (job) await client.patch(id).ifRevisionId(job._rev).set(values).unset(["suggestion", "reason"]).commit();
    else await client.create({ _id: id, _type: jobType, ...values });
    const response = await fetch("/api/photo-ai", {
      method: "POST", headers: { "Content-Type": "application/json" },
      cache: "no-store", redirect: "error", signal,
      body: JSON.stringify({ action: "suggestMapLocation", id, runId }),
    }).catch(() => null);
    const saved = await readJob();
    if (saved?.runId === runId && matchingSuggestion(photo, saved)) {
      onTask?.(saved);
      // Another editor may already have acted on the live result before
      // this tab receives its POST response.
      if (saved.status === "accepted" || saved.status === "dismissed") return { status: "complete" };
      if (saved.status === "complete" || saved.status === "unavailable" || saved.status === "error") {
        return { status: saved.status, reason: saved.reason };
      }
    }
    if (response?.ok && ["complete", "unavailable"].includes((await response.json()).status)) {
      return { status: "error", reason: "请刷新列表查看最新建议。" };
    }
    return failed;
  } catch {
    return failed;
  }
}
