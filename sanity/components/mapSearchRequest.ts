import type { SanityClient } from "sanity";
import {
  searchExpiry, searchIntent, searchLimit, searchPrefix, searchSlot, searchText, searchTimes, searchType,
  type MapSearchIntent, type SearchTime,
} from "../../src/lib/mapSearchIntent.mjs";

export type { MapSearchIntent };
type Slot = { _id: string; _rev: string };
type SearchJob = Slot & { runId: string; status: string; intent?: unknown; captureTimes?: unknown };
const available = `*[_type == "${searchType}" && _id in path("drafts.**") && (status == "idle" ||
  (status in ["queued","processing","complete","error"] && dateTime(_updatedAt) < dateTime(now()) - ${searchExpiry}))]
  | order(_updatedAt asc)[0...12]{_id,_rev}`;
const byRun = `*[_type == "${searchType}" && _id == $id && runId == $runId][0]`;
const busy = new WeakSet<SanityClient>();
const raw = { perspective: "raw" as const, useCdn: false };

// Only release the revision of this one private run. An interrupted request
// must not clear a newer search that has since taken its place.
async function release(client: SanityClient, id: string, runId: string, saved?: SearchJob | null) {
  const signal = AbortSignal.timeout(3000);
  const job = saved === undefined ? await client.fetch<SearchJob | null>(
    byRun + "{_id,_rev,runId}", { id, runId }, { ...raw, signal }) : saved;
  if (job?._id !== id || job.runId !== runId || !job._rev) return;
  await client.patch(id).ifRevisionId(job._rev).set({ status: "idle" })
    .unset(["runId", "input", "intent", "captureTimes"]).commit({ returnDocuments: false, signal });
}

export async function parseMapSearch(
  client: SanityClient, input: string, signal: AbortSignal,
): Promise<MapSearchIntent & { captureTimes?: SearchTime[] }> {
  signal.throwIfAborted();
  const text = searchText(input);
  if (!text) throw Error(`请输入不超过 ${searchLimit} 字的单行地点描述。`);
  if (busy.has(client)) throw Error("正在解析地点描述，请稍候。");
  busy.add(client);
  const request = AbortSignal.any([signal, AbortSignal.timeout(65_000)]);
  const options = { ...raw, signal: request };
  const api = { redirect: "error" as const, cache: "no-store" as const, signal: request };
  let id: string | undefined;
  let runId: string | undefined;
  let saved: SearchJob | null | undefined;
  try {
    const service = await fetch("/api/photo-ai", { ...api, method: "HEAD" });
    if (service.status !== 204) throw Error();
    const slots = await client.fetch<Slot[]>(available, {}, options);
    const slot = slots.find(row => searchSlot(row._id) && row._rev);
    request.throwIfAborted();
    id = slot?._id ?? searchPrefix + crypto.randomUUID();
    runId = crypto.randomUUID();
    const values = { runId, status: "queued", input: text };
    const write = { returnDocuments: false as const, signal: request };
    if (slot) await client.patch(id).ifRevisionId(slot._rev).set(values).unset(["intent", "captureTimes"]).commit(write);
    else await client.create({ _id: id, _type: searchType, ...values }, write);
    request.throwIfAborted();
    await fetch("/api/photo-ai", {
      ...api, method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "parseMapSearch", id, runId }),
    }).catch(() => undefined);
    // The POST may have succeeded even if its response was lost.
    request.throwIfAborted();
    saved = await client.fetch<SearchJob | null>(
      byRun + "{_id,_rev,runId,status,intent,captureTimes}", { id, runId }, options);
    request.throwIfAborted();
    if (saved?._id !== id || !saved._rev || saved.runId !== runId || saved.status !== "complete") throw Error();
    const intent = searchIntent(saved.intent, text);
    if (!intent) throw Error();
    const times = searchTimes(saved.captureTimes);
    return times.length ? { ...intent, captureTimes: times } : intent;
  } catch {
    signal.throwIfAborted();
    if (request.aborted) throw Error("解析地点描述超时，请稍后重试。");
    throw Error("暂时无法解析地点描述，可直接输入地名搜索。");
  } finally {
    if (id && runId) await release(client, id, runId, saved).catch(() => undefined);
    busy.delete(client);
  }
}
