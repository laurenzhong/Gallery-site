import type { SanityClient } from "sanity";
import { photoCoordinate, validCoordinate, type PositionedPhoto } from "./photoMapPosition.ts";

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
const fields = "{_id,_rev,_updatedAt,runId,photoId,assetId,date,capturedLocal,status,reason,suggestion}";
const active = (job: MapSuggestion) => ["queued", "processing"].includes(job.status)
  && Date.now() - Date.parse(job._updatedAt) < 180_000;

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

export async function readMapSuggestions(client: SanityClient) {
  const rows = await client.fetch<MapSuggestion[]>(
    `*[_type == "${jobType}" && _id in path("drafts.**") && !(status in ["dismissed", "accepted"])]${fields}`,
    {}, { perspective: "raw", useCdn: false },
  );
  return new Map(rows.map(job => [job.photoId, job]));
}

export async function dismissMapSuggestion(client: SanityClient, task: MapSuggestion) {
  if (task._id !== prefix + task.photoId || !task._rev) throw Error("建议与照片不匹配。");
  await client.patch(task._id).ifRevisionId(task._rev).set({ status: "dismissed" })
    .unset(["suggestion", "reason"]).commit({ returnDocuments: false });
}

export async function requestMapSuggestion(
  client: SanityClient, photoId: string, { refresh = false, importBatch }: { refresh?: boolean; importBatch?: string } = {},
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
      if (job.status === "complete") return { status: "complete" };
      if (job.status === "dismissed" || job.status === "accepted") return { status: "unavailable" };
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
