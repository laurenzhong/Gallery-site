import { useEffect, useMemo, useState } from "react";
import { useClient, type SanityDocument } from "sanity";
import { useRouter } from "sanity/router";
import { usePaneRouter } from "sanity/structure";
import { initialGalleryFeature, visiblePhoto } from "../../src/lib/galleryFeatureDefaults";
import {
  makeEdition,
  makeStory,
  rankCandidates,
  remainingCandidates,
  creationExpired,
  type Candidate,
  type CreationJob,
  type Proposal,
} from "./creationDrafts";
import { readLibrarySelection } from "./librarySelection";

const candidates = `*[_type=="photo" && ${visiblePhoto} && aiEnabled!=false] | order(date desc, _id asc) {
  _id,_rev,title,caption,date,subjects,conditions,rating,"place":place->title,
  "src":image.asset->url,"hash":image.asset->sha1hash,"time":image.asset->metadata.exif.DateTimeOriginal
}`;
export default function CreationStudio() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const { params = {}, setParams } = usePaneRouter();
  const router = useRouter();
  const [catalog, load] = useState<Candidate[]>([]);
  const [ready, loaded] = useState(false);
  const [mode, choose] = useState<CreationJob["mode"]>("story");
  const [theme, type] = useState("");
  const [ids, pick] = useState<string[]>([]);
  const [job, setJob] = useState<CreationJob>();
  const [busy, setBusy] = useState(false);
  const [alert, warn] = useState("");
  const [limit, show] = useState(24);
  const [consent, allow] = useState(false);
  const [tick, retry] = useState(0);
  const byId = useMemo(() => new Map(catalog.map(p => [p._id, p])), [catalog]);
  const ranked = useMemo(() => rankCandidates(catalog, theme), [catalog, theme]);
  const remaining = remainingCandidates(catalog, ids, ranked);
  const value = useMemo<Proposal | undefined>(() => {
    try {
      return job?.proposal ? JSON.parse(job.proposal) : undefined;
    } catch {
      return undefined;
    }
  }, [job]);
  const docType = mode === "story" ? "story" : "exhibitionProgram";
  const go = (id: string) => router.navigateIntent("edit", { id, type: docType });
  useEffect(() => {
    const ac = new AbortController();
    loaded(false);
    warn("");
    setJob(undefined);
    allow(false);
    void Promise.all([
      client.fetch<Candidate[]>(candidates, {}, { perspective: "published", useCdn: false, signal: ac.signal }),
      params.job?.startsWith("drafts.studio-creation-") ? client.getDocument<CreationJob>(params.job) : undefined,
    ])
      .then(([photos, saved]) => {
        if (ac.signal.aborted) return;
        load(photos);
        loaded(true);
        if (saved) {
          setJob(saved);
          choose(saved.mode);
          type(saved.prompt);
          pick(saved.ids);
          if (params.delivery === "unknown" && saved.status !== "complete")
            warn("未能确认 AI 任务是否收到。请刷新确认结果，避免重复提交。");
          return;
        }
        const given = readLibrarySelection();
        const selected = rankCandidates(
          given.flatMap(id => photos.filter(p => p._id === id)),
          ""
        ).slice(0, 24);
        pick(selected.map(p => p._id));
        if (selected.length !== given.length) warn("已略过隐藏、重复、未授权 AI 或超过 24 张的照片。");
      })
      .catch(() => {
        if (!ac.signal.aborted) warn("读取失败，稍后可重新加载。");
      });
    return () => ac.abort();
  }, [client, params.job, params.delivery, tick]);
  function openJob(key: string, delivered: boolean) {
    setParams({ tab: "create", job: key, delivery: delivered ? undefined : "unknown" });
  }
  async function generate() {
    if (busy || !consent || ids.length < 2 || ids.length > 24) return;
    setBusy(true);
    warn("");
    let saved = "",
      delivered = false;
    try {
      const service = await fetch("/api/photo-ai", { method: "HEAD", cache: "no-store" });
      if (service.status !== 204) throw Error("当前环境未接通 AI 服务。");
      const runId = crypto.randomUUID();
      const id = "drafts.studio-creation-" + runId;
      const sorted =
        mode === "story"
          ? ids.slice().sort((a, b) => {
              const time = (v: string) => byId.get(v)?.time || byId.get(v)?.date || "9999";
              return time(a).localeCompare(time(b));
            })
          : ids;
      await client.create({
        _id: id,
        _type: "galleryCreationRequest",
        runId,
        status: "queued",
        consent: true,
        ids: sorted,
        selectedRevisions: sorted.map(key => byId.get(key)!._rev),
        mode,
        prompt: theme.trim(),
      });
      saved = id;
      const response = await fetch("/api/photo-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "createGalleryProposal", id, runId }),
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw Error("任务暂时没有返回结果，请查看 AI 任务。");
      delivered = true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "创建失败，请检查权限。");
    } finally {
      setBusy(false);
      allow(false);
      if (saved) openJob(saved, delivered);
    }
  }
  async function save() {
    if (!job || job.status !== "complete" || job.target || !value || busy) return;
    setBusy(true);
    warn("");
    try {
      const docs = await client.getDocuments(job.ids);
      if (docs.some((d, i) => !d || d._rev !== job.revisions?.[i] || d.aiEnabled === false || d.isHidden))
        throw Error("选片已变更，请重新选片生成，避免写入旧结果。");
      const target = mode === "story" ? "series-" + job.runId : "exhibitionProgram";
      const tx = client.transaction().patch(job._id, p => p.ifRevisionId(job._rev).set({ target }));
      if (mode === "story") tx.create(makeStory(job, value));
      else {
        const edition = makeEdition(job, value);
        const [draft, live] = await client.getDocuments<SanityDocument & { editions?: unknown[] }>([
          "drafts." + target,
          target,
        ]);
        if (draft)
          tx.patch(draft._id, p =>
            p.ifRevisionId(draft._rev).set({ editions: [...(draft.editions || []), edition] })
          );
        else {
          const base = live
            ? Object.fromEntries(Object.entries(live).filter(([key]) => !key.startsWith("_")))
            : initialGalleryFeature(
                "exhibitionProgram",
                await client.fetch(
                  `*[_type=="photo" && ${visiblePhoto}]{"id":_id,"hash":image.asset->sha1hash}`,
                  {},
                  { perspective: "published", useCdn: false }
                )
              );
          tx.create({
            ...base,
            _id: "drafts." + target,
            _type: target,
            editions: [...((base as { editions?: unknown[] }).editions || []), edition],
          });
        }
      }
      await tx.commit();
      setJob({ ...job, target });
      go(target);
    } catch (e) {
      warn(e instanceof Error ? e.message : "草稿未写入，请检查版本或权限。");
    } finally {
      setBusy(false);
    }
  }
  const step = job?.status;
  function modify() {
    setJob(undefined);
    allow(false);
    warn("");
  }
  return (
    <>
      <div className="wb-tools">
        <button
          disabled={busy}
          aria-pressed={mode === "story"}
          onClick={() => {
            choose("story");
            modify();
          }}
        >
          一组照片写一篇手记
        </button>
        <button
          disabled={busy}
          aria-pressed={mode === "exhibition"}
          onClick={() => {
            choose("exhibition");
            modify();
          }}
        >
          主题策展
        </button>
        <button disabled={busy} onClick={() => retry(t => t + 1)}>
          重新读取
        </button>
      </div>
      {alert && <p role="alert">{alert}</p>}
      {!ready && !alert && <p role="status">正在读取选片…</p>}
      {value && job ? (
        <section>
          <h2>{value.title}</h2>
          <small>{value.english}</small>
          <p>{value.excerpt}</p>
          {byId.has(value.cover) && (
            <img alt="建议封面" src={byId.get(value.cover)!.src + "?w=600&auto=format"} />
          )}
          {value.body?.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {value.chapters?.map(c => (
            <div key={c._key}>
              <h3>{c.title}</h3>
              <div className="wb-tiles">
                {c.frames.map(id =>
                  byId.has(id) ? (
                    <img key={id} alt={byId.get(id)!.title} src={byId.get(id)!.src + "?w=300&auto=format"} />
                  ) : (
                    <span key={id}>照片已不可用</span>
                  )
                )}
              </div>
            </div>
          ))}
          <p className="wb-muted">
            {mode === "story"
              ? "写入全新的手记草稿，可继续编辑再发布。"
              : "追加到展览馆草稿末尾，默认隐藏。请审核后开启展示。"}
          </p>
          <div className="wb-tools">
            <button
              className="primary"
              disabled={busy}
              onClick={() => (job.target ? go(job.target) : void save())}
            >
              {job.target ? "打开草稿" : "保存为草稿"}
            </button>
            <button disabled={busy} onClick={modify}>
              调整后重新生成
            </button>
          </div>
        </section>
      ) : (
        <>
          {step && job && (
            <p role="status">
              {creationExpired(job)
                ? "任务已过期，请核对选片后重新生成。"
                : step === "error" || step === "complete"
                  ? "方案不可用，请检查选片与授权后重试。"
                  : "任务等待结果，可稍后重读。若长时间未完成，再提交新任务。"}
            </p>
          )}
          <label>
            创作主题与补充说明
            <textarea
              disabled={busy}
              maxLength={800}
              value={theme}
              placeholder="例如，选取一组沿海的蓝调作品，按远景到近景编排"
              onChange={e => {
                type(e.target.value);
                modify();
              }}
            />
          </label>
          <div className="wb-tools">
            <button
              disabled={busy}
              onClick={() => {
                pick(ranked.slice(0, 12).map(p => p._id));
                modify();
              }}
            >
              按关键词与星级初选 12 张
            </button>
            <button
              disabled={busy}
              onClick={() => {
                pick([]);
                modify();
              }}
            >
              清空选片
            </button>
            <span>{ids.length} / 24 张</span>
          </div>
          <p className="wb-muted">
            仅列出已公开且未关闭 AI
            的原图，同图只取一张。旧照片需下方单次授权。手记按拍摄时间排序，策展由模型筛选。
          </p>
          <div className="wb-tiles">
            {[...ids, ...remaining.slice(0, limit).map(p => p._id)].map(id => {
              const p = byId.get(id),
                selected = ids.includes(id);
              return (
                <button
                  key={id}
                  aria-pressed={selected}
                  disabled={busy || (!selected && ids.length >= 24)}
                  onClick={() => {
                    modify();
                    pick(selected ? ids.filter(x => x !== id) : [...ids, id]);
                  }}
                >
                  {p && <img alt="" loading="lazy" src={p.src + "?w=300&h=230&fit=max&auto=format"} />}
                  {p?.title || "已不可用 · 点此移除"}
                </button>
              );
            })}
          </div>
          {remaining.length > limit && <button onClick={() => show(l => l + 24)}>查看更多</button>}
          <div className="wb-box">
            <label>
              <input type="checkbox" disabled={busy} checked={consent} onChange={e => allow(e.target.checked)} />{" "}
              同意将所选预览图、日期、允许使用的地点和说明发送给配置的 AI 服务，可能产生用量费用。
            </label>
          </div>
          <button
            className="primary"
            disabled={
              busy || !ready || !consent || ids.length < 2 || ids.length > 24 || ids.some(id => !byId.has(id))
            }
            onClick={() => void generate()}
          >
            {busy ? "正在生成…" : "生成方案"}
          </button>
        </>
      )}
    </>
  );
}
