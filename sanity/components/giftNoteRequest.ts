import type { SanityClient } from "sanity";
import { giftNoteSourceQuery } from "../../src/lib/giftNotePolicy.ts";

type Job = {
  _type: string; _rev: string; _updatedAt: string; photoId: string; assetId: string;
  runId: string; status: "queued" | "processing" | "complete" | "error"; note?: string;
};

const jobQuery = `*[_id == $id][0]{_type,_rev,_updatedAt,photoId,assetId,runId,status,note}`;
const wait = () => new Promise<void>(resolve => setTimeout(resolve, 500));
const busy = "短笺正在生成，请稍后再查看。";
const failed = "未能生成短笺，请手动重试。";
class NoteError extends Error {}

function checkedNote(value: unknown) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || Array.from(text).length > 120) throw new NoteError(failed);
  return text;
}

export async function requestGiftNote(client: SanityClient, photoId: string, refresh = false): Promise<string> {
  if (typeof photoId !== "string" || !/^[A-Za-z0-9_-]{1,108}$/.test(photoId)) throw new NoteError("请选择已发布的照片。");
  const id = "drafts.ai-gift-note-" + photoId;
  const signal = AbortSignal.timeout(180_000);
  const options = { perspective: "raw" as const, useCdn: false, signal };
  const readJob = async () => {
    const job = await client.fetch<Job | null>(jobQuery, { id }, options);
    if (job && (job._type !== "photoGiftNoteRequest" || job.photoId !== photoId || !job._rev || !job.runId)) {
      throw new NoteError("短笺任务与当前照片不匹配。");
    }
    return job;
  };
  const sourceAsset = async () => {
    const source = await client.fetch<{ _id: string; assetId: string } | null>(giftNoteSourceQuery, { photoId }, options);
    if (source?._id !== photoId || typeof source.assetId !== "string" || !source.assetId) {
      throw new NoteError("请检查照片是否公开、图片是否已同步并允许 AI 生成。");
    }
    return source.assetId;
  };

  try {
    // Capture the revision before waiting for the Studio selection to autosave.
    const [job] = await Promise.all([readJob(), wait()]);
    const assetId = await sourceAsset();
    const same = job?.assetId === assetId;
    if (same && !refresh && job.status === "complete") return checkedNote(job.note);
    const deliver = async (note: unknown) => {
      if (await sourceAsset() !== assetId) throw new NoteError("照片已更换，请重新选择。");
      return checkedNote(note);
    };
    // A different tab owns the request. Only read its result, never redispatch.
    const recover = async (runId?: string) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) await wait();
        const current = await readJob();
        if (!current || current.assetId !== assetId ||
            (runId ? current.runId !== runId : current.runId === job?.runId)) continue;
        if (current.status === "complete") return deliver(current.note);
        if (current.status === "error") throw new NoteError(failed);
      }
      throw new NoteError(busy);
    };
    if (job && (job.status === "queued" || job.status === "processing")) {
      const expired = Date.now() - Date.parse(job._updatedAt) >= 180_000;
      if (!expired) {
        if (!same) throw new NoteError(busy);
        return await recover(job.runId);
      }
    }
    if (same && !refresh) throw new NoteError(failed);

    const api = await fetch("/api/photo-ai", { method: "HEAD", cache: "no-store", redirect: "error", signal });
    if (api.status !== 204) throw new NoteError("当前后台未接通 AI 服务。");
    const runId = crypto.randomUUID();
    const fields = { photoId, assetId, runId, status: "queued" };
    try {
      if (job) await client.patch(id).ifRevisionId(job._rev).set(fields).unset(["note", "error"]).commit();
      else await client.create({ _id: id, _type: "photoGiftNoteRequest", ...fields });
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode;
      if (status === 409 || status === 412) return await recover();
      throw error;
    }
    const response = await fetch("/api/photo-ai", {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", redirect: "error", signal,
      body: JSON.stringify({ action: "generateGiftNote", id, runId }),
    }).catch(() => null);
    if (!response || response.status === 409) return await recover(runId);
    if (!response.ok) throw new NoteError(failed);
    const result = await response.json();
    if (result?.status !== "complete") throw new NoteError(failed);
    return await deliver(result.note);
  } catch (error) {
    if (error instanceof NoteError) throw error;
    const status = (error as { statusCode?: number })?.statusCode;
    if (status === 401 || status === 403) throw new NoteError("没有生成短笺的编辑权限。");
    throw new NoteError(signal.aborted ? "生成超时，请稍后查看结果。" : failed);
  }
}
