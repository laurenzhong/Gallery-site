import { useEffect, useState } from "react";
import { buildStatus, stepLabel, validBuild, type SiteBuild, type Workflow } from "./releaseState";

const when = (value?: string) => value && Number.isFinite(Date.parse(value)) ?
  new Date(value).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "medium" }) : "暂无记录";

async function read(path: string, signal: AbortSignal) {
  try {
    const result = await fetch(path, { method: "GET", cache: "no-store", credentials: "omit",
      referrerPolicy: "no-referrer", redirect: "error", signal });
    if (result.ok) return await result.json();
  } catch { /* The Studio can be hosted separately from the public site. */ }
  return undefined;
}

function Job({ run, latest }: { run: Workflow; latest?: string }) {
  const date = run.ended || run.started || run.created;
  return <p>
    <strong>{run.cms ? "CMS 图片任务" : "其他图片任务"} · {stepLabel(run)}</strong>
    <small>{run.ended ? "结束" : run.started ? "开始" : "提交"}于 {when(date)}</small>
    {run.images && <small>图片生成与发布 · {stepLabel(run.images)} · {when(run.images.ended || run.images.started)}</small>}
    {run.refresh && <small>静态站刷新步骤 · {stepLabel(run.refresh)} · {when(run.refresh.ended || run.refresh.started)}</small>}
    {!run.images && !run.refresh && run.state === "success" && <small>未获取具体步骤，暂不能确认刷新请求。</small>}
    {run.cms && Date.parse(latest ?? "") > Date.parse(run.created ?? "") &&
      <small>此任务提交后仍有新内容写入。</small>}
  </p>;
}

export function ReleaseStatus({ latest, visible }: { latest?: string; visible: number }) {
  const [snapshot, setSnapshot] = useState<{ build?: SiteBuild; runs?: Workflow[]; at: string }>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    const control = new AbortController();
    let active = true;
    setBusy(true);
    const timer = setTimeout(() => control.abort(), 11500);
    void Promise.all([read("/gallery-release.json", control.signal), read("/api/gallery-workflow", control.signal)])
      .then(([build, jobs]) => {
        if (!active) return;
        clearTimeout(timer);
        const runs = jobs?.empty === true ? [] : Array.isArray(jobs?.runs) &&
          jobs.runs.every((r: Workflow) => r && typeof r.state === "string" && typeof r.cms === "boolean") ?
            jobs.runs.slice(0, 2) : undefined;
        setSnapshot({ at: new Date().toISOString(), build: validBuild(build) ? build : undefined, runs });
        setBusy(false);
      });
    return () => { active = false; clearTimeout(timer); control.abort(); };
  }, [latest, visible, refresh]);

  const { build, runs } = snapshot ?? {};
  const cms = runs?.find(run => run.cms);
  return <section>
    <h2>网站更新</h2>
    <p>Sanity 最近发布内容的写入时间<small>{when(latest)}</small></p>
    {runs?.map((run, i) => <Job key={i} run={run} latest={latest} />)}
    {snapshot && !runs && <p className="wb-muted">未读取到图片任务。状态接口可能未部署、缺少权限或暂时不可用。</p>}
    {runs && !cms && <p className="wb-muted">最近的任务记录中没有 CMS 触发的图片任务。</p>}
    {build && <p><strong>{build.production ? "线上静态构建" : "当前站点构建"}</strong> · {when(build.builtAt)}
      <small>{build.images ? build.images + " 个优化文件" : "使用图库源图"} · 站点地图 {build.pages} 个链接，含 {build.stories} 篇手记</small></p>}
    <p role="status">{busy ? "正在核对网站更新…" : buildStatus(build, latest, visible, cms)}</p>
    <div className="wb-tools">
      <button type="button" disabled={busy} onClick={() => setRefresh(n => n + 1)}>重新检查</button>
      <a target="_blank" rel="noreferrer" href="https://github.com/laurenzhong/Gallery-site/actions/workflows/publish-gallery-images.yml">查看图片与刷新任务 ↗</a>
    </div>
    {snapshot && <small>查询于 {when(snapshot.at)}。任务状态最多缓存 45 秒。刷新步骤成功后，还需等待线上构建。</small>}
  </section>;
}
