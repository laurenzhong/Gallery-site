import { useEffect, useState } from "react";
import { useClient } from "sanity";
import { useRouter } from "sanity/router";
import { usePaneRouter } from "sanity/structure";
import { creationExpired } from "./creationDrafts";

type Job = {
  _id: string;
  _type: string;
  _rev: string;
  _updatedAt: string;
  title?: string;
  image?: string;
  storyId?: string;
  batch?: string;
  photoId?: string;
  status: string;
  error?: string;
  aiEnabled?: boolean;
  caption?: string;
  altText?: string;
  result?: { title?: string; caption?: string; altText?: string; storyId?: string };
};
const jobsQuery = `{
  "photos": *[_type=="photo" && !(_id in path("drafts.**")) && !(_id in path("versions.**")) && defined(aiClassification.status)]{
    _id,_type,_rev,_updatedAt,title,caption,altText,"batch":importBatch,"image":image.asset->url,
    "aiEnabled": aiEnabled != false && !defined(*[_id=="drafts."+^._id && (aiEnabled==false || !defined(image.asset._ref) || image.asset._ref!=^.image.asset._ref)][0]._id),
    "status":aiClassification.status,"error":aiClassification.error,"result":aiClassification{title,caption,altText,storyId}
  },
  "drafts": *[_type in ["galleryCreationRequest","photoStoryRequest","photoFocusRequest"] && _id in path("drafts.**")]{
    _id,_rev,_type,_updatedAt,status,storyId,photoId,error,"title":select(mode=="exhibition"=>"策展提案", mode=="story"=>"多图手记", _type=="photoFocusRequest"=>"封面焦点", "手记草稿")
  }
}`;
const labels: Record<string, string> = {
  error: "失败",
  processing: "处理中",
  queued: "等待中",
  suggested: "待审核",
  approved: "已完成",
  complete: "已完成",
};
function state(job: Job) {
  return job.status === "complete" ? "approved" : job.status;
}
export default function TaskCenter() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const router = useRouter();
  const { setParams, params = {} } = usePaneRouter();
  const [jobs, update] = useState<Job[]>([]);
  const [tab, choose] = useState(params.filter === "error" ? "error" : "all");
  const [batch, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, tell] = useState("");
  const [error, fail] = useState("");
  const [tick, refresh] = useState(0);
  const [limit, more] = useState(30);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const res = await client.fetch<{ photos: Job[]; drafts: Job[] }>(
          jobsQuery,
          {},
          { perspective: "raw", useCdn: false, signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        const all = [
          ...res.photos,
          ...res.drafts.map(j =>
            creationExpired(j) ? { ...j, status: "error", error: "任务已过期，请先复核再重试。" } : j
          ),
        ].sort((a, b) => b._updatedAt.localeCompare(a._updatedAt));
        update(all);
        fail("");
        if (
          all.some(
            j => ["processing", "queued"].includes(j.status) && Date.now() - Date.parse(j._updatedAt) < 600000
          )
        )
          timer = window.setTimeout(load, 8000);
      } catch {
        if (!controller.signal.aborted) fail("无法读取任务，请刷新重试。");
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [client, tick]);
  const batches = [...new Set(jobs.flatMap(j => (j.batch ? [j.batch] : [])))];
  const pool = jobs.filter(j => !batch || j.batch === batch);
  const list = pool.filter(j => tab === "all" || state(j) === tab);
  const retryable = list.filter(j => j._type === "photo" && j.status === "error" && j.aiEnabled !== false);
  async function queue(items: Job[]) {
    if (
      busy ||
      !items.length ||
      !window.confirm(`将 ${items.length} 张照片按原有位置授权提交给 AI 服务，可能产生用量费用。继续吗？`)
    )
      return;
    setBusy(true);
    tell("正在提交…");
    let ok = 0;
    for (let i = 0; i < items.length; i += 4) {
      const results = await Promise.allSettled(
        items
          .slice(i, i + 4)
          .map(job =>
            client
              .patch(job._id)
              .ifRevisionId(job._rev)
              .set({ "aiClassification.status": "queued" })
              .unset(["aiClassification.error", "aiClassification.startedAt", "aiClassification.runId"])
              .commit()
          )
      );
      ok += results.filter(r => r.status === "fulfilled").length;
    }
    tell(
      `已提交 ${ok} 项${ok === items.length ? "" : "，有 " + (items.length - ok) + " 项已变更或提交失败，请检查后重试"}。`
    );
    setBusy(false);
    refresh(v => v + 1);
  }
  return (
    <>
      <div className="wb-tools">
        <select aria-label="按导入批次" value={batch} onChange={e => select(e.target.value)}>
          <option value="">全部批次</option>
          {batches.map(b => (
            <option key={b} value={b}>
              批次 {b.slice(0, 8)}
            </option>
          ))}
        </select>
        <button onClick={() => refresh(v => v + 1)}>刷新</button>
        <button disabled={busy || !retryable.length} onClick={() => void queue(retryable)}>
          重试失败的分类任务（{retryable.length}）
        </button>
      </div>
      <div className="wb-tools">
        {["all", "error", "processing", "queued", "suggested", "approved"].map(k => (
          <button
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              choose(k);
              more(30);
            }}
          >
            {labels[k] || "全部"} {k === "all" ? pool.length : pool.filter(j => state(j) === k).length}
          </button>
        ))}
      </div>
      <p className="wb-muted">
        分类只重试允许 AI 的照片。单图手记与焦点任务请回到对应照片重试，多图任务可打开原方案。
      </p>
      {error && <p role="alert">{error}</p>}
      <p role="status">{message}</p>
      {!list.length && <p>暂无符合条件的任务。</p>}
      {list.slice(0, limit).map(j => {
        const photo = j._type === "photo" ? j._id : j.photoId;
        const story = j.storyId || j.result?.storyId;
        return (
          <article key={j._id}>
            <div className="wb-row">
              {j.image && <img alt="" loading="lazy" src={j.image + "?w=110&h=86&fit=crop&auto=format"} />}
              <div className="wb-grow">
                <b>{j.title || "未命名"}</b>
                <small>
                  {labels[j.status] ?? j.status} · {new Date(j._updatedAt).toLocaleString("zh-CN")}
                </small>
                {j.error && <small>{j.error}</small>}
              </div>
              {j._type === "photo" && !["queued", "processing"].includes(j.status) && j.aiEnabled !== false && (
                <button disabled={busy} onClick={() => void queue([j])}>
                  {j.status === "error" ? "重试" : "重新生成"}
                </button>
              )}
              {photo && (
                <button onClick={() => router.navigateIntent("edit", { id: photo, type: "photo" })}>
                  编辑照片
                </button>
              )}
              {story && (
                <button
                  onClick={() =>
                    router.navigateIntent("edit", { id: story.replace(/^drafts\./, ""), type: "story" })
                  }
                >
                  查看手记
                </button>
              )}
              {j._type === "galleryCreationRequest" && (
                <button onClick={() => setParams({ tab: "create", job: j._id })}>查看方案</button>
              )}
            </div>
            {j.result?.title && (
              <details>
                <summary>对比当前文案与 AI 建议</summary>
                {(["title", "caption", "altText"] as const).map(field => (
                  <div key={field}>
                    <h3>{{ title: "标题", caption: "说明", altText: "替代文本" }[field]}</h3>
                    <p>当前 · {j[field] || "未填写"}</p>
                    <p>建议 · {j.result?.[field] || "无"}</p>
                  </div>
                ))}
              </details>
            )}
          </article>
        );
      })}
      {limit < list.length && <button onClick={() => more(n => n + 30)}>查看更多</button>}
    </>
  );
}
