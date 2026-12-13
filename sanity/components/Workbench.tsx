import { lazy, Suspense, useEffect, useState } from "react";
import { useClient } from "sanity";
import { useRouter } from "sanity/router";
import { usePaneRouter } from "sanity/structure";
import { ArrowRight, RefreshCw, Upload, Plus, Newspaper, Aperture, LayoutGrid, WandSparkles } from "lucide-react";
import {
  storyPublicationQuery,
  storyPublicationRows,
  type StoryPublicationSnapshot,
} from "../../src/lib/storyPublication";
import { hiddenReferencedPhotoFilter } from "./photoReferenceSources";
import { ReleaseStatus } from "./ReleaseStatus";
import "./workbench.css";

const Creation = lazy(() => import("./CreationStudio"));
const Tasks = lazy(() => import("./TaskCenter"));
const nav = [
  ["overview", "概览", LayoutGrid],
  ["journal", "手记发布", Newspaper],
  ["tasks", "AI 任务", WandSparkles],
  ["create", "多图创作", Aperture],
] as const;
const types = [
  "photo",
  "story",
  "album",
  "pageContent",
  "mapRoute",
  "exhibitionProgram",
  "yearbookSettings",
  "lightClockSettings",
  "archiveSettings",
  "atlasSettings",
  "siteSettings",
];
const fields =
  '{_id, _type, _updatedAt, "title": coalesce(title, siteTitle, pageKey, _type), "image": coalesce(image.asset->url, coverPhoto->image.asset->url, heroPhoto->image.asset->url)}';
const overviewQuery = `{
  "photos": count(*[_type=="photo"]),
  "assets": count(array::unique(array::compact(*[_type=="photo"].image.asset._ref))),
  "missing": count(*[_type=="photo" && (!defined(date) || date=="")]),
  "loose": count(*[_type=="photo" && !defined(album._ref)]),
  "errors": count(*[_type=="photo" && aiClassification.status=="error"]),
  "hidden": count(*[${hiddenReferencedPhotoFilter}]),
  "latest": (*[_type=="photo" && defined(importBatch)] | order(_createdAt desc))[0].importBatch,
  "recent": *[_type in ${JSON.stringify(types)}] | order(_updatedAt desc)[0...8]${fields},
  "imported": *[_type=="photo"] | order(_createdAt desc)[0...8]${fields}
}`;
const draftsQuery = `*[_type in ${JSON.stringify(types)} && _id in path("drafts.**")] | order(_updatedAt desc)[0...80]${fields}`;
type RecordItem = { _id: string; _type: string; title: string; image?: string; _updatedAt: string };
type Overview = {
  photos: number;
  assets: number;
  missing: number;
  loose: number;
  errors: number;
  hidden: number;
  latest?: string;
  recent: RecordItem[];
  imported: RecordItem[];
};
type Row = ReturnType<typeof storyPublicationRows>[number];
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }) : "暂无记录";
const kinds: Record<string, string> = {
  photo: "照片",
  story: "手记",
  album: "相册",
  mapRoute: "路线",
  pageContent: "页面",
  exhibitionProgram: "展览",
  yearbookSettings: "年鉴",
  atlasSettings: "地图",
  lightClockSettings: "光影时钟",
  archiveSettings: "归档",
  siteSettings: "网站设置",
};

function Publication({ rows }: { rows: Row[] }) {
  const { params = {} } = usePaneRouter();
  const [status, filter] = useState(params.filter === "off" ? "off" : "all");
  const [term, search] = useState("");
  const router = useRouter();
  const list = rows.filter(
    r =>
      (status === "all" || (status === "off" ? !r.visible : status === r.status)) &&
      [r.title, r.coverTitle, r.reason].join(" ").toLowerCase().includes(term.trim().toLowerCase())
  );
  return (
    <>
      <h2>手记在网站上的显示情况</h2>
      <p className="wb-muted">
        编号对应网站手记目录，置顶优先。这里只列出已发布文档。独立发布仍需公开封面。
      </p>
      <div className="wb-tools">
        <input
          type="search"
          placeholder="查标题、封面或未展示原因"
          aria-label="搜索手记"
          value={term}
          onChange={e => search(e.target.value)}
        />
        <select aria-label="展示状态" value={status} onChange={e => filter(e.target.value)}>
          {Object.entries({
            all: "全部",
            visible: "已展示",
            off: "所有未展示",
            unplaced: "封面未被采用",
            scheduled: "定时中",
            hidden: "已隐藏",
            missingCover: "缺少封面",
            unavailableCover: "封面不可见",
            missingTitle: "缺少标题",
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <span role="status">{list.length} 篇</span>
      </div>
      {list.map(row => (
        <div className="wb-row" key={row.id}>
          <div className="wb-grow">
            <b>{row.position && `${row.position}. `}{row.title || "未命名手记"}</b>
            <small>
              {row.isPinned && "置顶 · "}
              {row.independent ? "独立发布 · " : ""}
              {row.reason}
              {row.status === "scheduled" && " · " + when(row.publishedAt)}
            </small>
          </div>
          {row.coverId && (
            <button onClick={() => router.navigateIntent("edit", { id: row.coverId!, type: "photo" })}>
              查看封面
            </button>
          )}
          <button onClick={() => router.navigateIntent("edit", { id: row.id, type: "story" })}>编辑</button>
          {row.visible && row.slug && (
            <a
              href={
                new URL(
                  "/stories/" + encodeURIComponent(row.slug),
                  process.env.SANITY_STUDIO_PREVIEW_URL || "https://www.queenstown.top"
                ).href
              }
              target="_blank"
              rel="noreferrer"
            >
              线上查看 ↗
            </a>
          )}
        </div>
      ))}
    </>
  );
}

export function Workbench() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const { params = {}, setParams } = usePaneRouter();
  const router = useRouter();
  const tab = nav.some(([key]) => key === params.tab) ? params.tab : "overview";
  const choose = (tab: string) => setParams({ tab });
  const [tick, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<Overview>();
  const [drafts, setDrafts] = useState<RecordItem[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, fail] = useState(false);
  const [recent, show] = useState<"recent" | "drafts" | "imported">("recent");
  const [synced, sync] = useState("");
  useEffect(() => {
    if (tab !== "overview" && tab !== "journal") return;
    const controller = new AbortController();
    const options = { signal: controller.signal, perspective: "published" as const, useCdn: false };
    setBusy(true);
    fail(false);
    void Promise.all([
      client.fetch<Overview>(overviewQuery, {}, options),
      client.fetch<StoryPublicationSnapshot>(storyPublicationQuery, {}, options),
      client.fetch<RecordItem[]>(draftsQuery, {}, { ...options, perspective: "raw" }),
    ])
      .then(([summary, stories, items]) => {
        if (controller.signal.aborted) return;
        const rows = storyPublicationRows(stories);
        setData(summary);
        setRows(rows);
        setDrafts(items);
        sync(new Date().toISOString());
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [client, tick, tab]);
  function go(ids: string[], params?: Record<string, string>) {
    router.navigate({ panes: ids.map((id, i) => [{ id, params: i === ids.length - 1 ? params : undefined }]) });
  }
  const library = (params?: Record<string, string>) => go(["photos", "photos.all"], params);
  const visible = rows.filter(r => r.visible).length;
  const entries = recent === "drafts" ? drafts : data?.[recent] || [];
  return (
    <div className="wb-shell">
      <main className="wb">
        <div className="wb-tools">
          <h1 className="wb-grow">摄影工作台</h1>
          <button onClick={() => router.navigateIntent("create", { type: "story" })}>
            <Plus />
            写手记
          </button>
          <button className="primary" onClick={() => go(["photos", "photos.import"])}>
            <Upload />
            导入照片
          </button>
        </div>
        <nav aria-label="摄影工作台">
          {nav.map(([key, title, Icon]) => (
            <button key={key} aria-pressed={tab === key} onClick={() => choose(key)}>
              <Icon />
              {title}
            </button>
          ))}
        </nav>
        <Suspense fallback={<p role="status">正在打开…</p>}>
          {tab === "tasks" ? (
            <Tasks />
          ) : tab === "create" ? (
            <Creation />
          ) : (
            <>
              <div className="wb-tools">
                <span className="wb-grow wb-muted" role="status">
                  {busy
                    ? "正在同步…"
                    : error
                      ? "读取失败，已有记录可能过时。"
                      : synced
                        ? "数据更新于 " + when(synced)
                        : ""}
                </span>
                <button disabled={busy} onClick={() => reload(v => v + 1)}>
                  <RefreshCw />
                  刷新
                </button>
              </div>
              {tab === "journal" ? (
                <Publication rows={rows} />
              ) : (
                data && (
                  <>
                    <div className="wb-metrics">
                      <button onClick={() => library()}>
                        <strong>{data.photos}</strong>照片记录
                      </button>
                      <button onClick={() => library()}>
                        <strong>{data.assets}</strong>独立原图
                      </button>
                      <button onClick={() => choose("journal")}>
                        <strong>{rows.length}</strong>已发布手记
                      </button>
                      <button onClick={() => choose("journal")}>
                        <strong>{visible}</strong>网站展示手记
                      </button>
                    </div>
                    <div className="wb-columns">
                      <section>
                        <h2>待检查</h2>
                        {(
                          [
                            [
                              "已发布但未展示的手记",
                              rows.length - visible,
                              () => setParams({ tab: "journal", filter: "off" }),
                            ],
                            ["AI 处理失败", data.errors, () => setParams({ tab: "tasks", filter: "error" })],
                            ["缺少拍摄日期", data.missing, () => library({ missing: "date" })],
                            ["未分配相册", data.loose, () => library({ album: "unassigned" })],
                            [
                              "已隐藏但仍有引用",
                              data.hidden,
                              () => go(["publishing", "publishing.hidden-photos"]),
                            ],
                          ] as const
                        ).map(([title, count, action]) => (
                          <button className="wb-link" key={title} onClick={action}>
                            <span className="wb-grow">{title}</span>
                            <b>{count}</b>
                            <ArrowRight />
                          </button>
                        ))}
                      </section>
                      <ReleaseStatus latest={data.recent[0]?._updatedAt} visible={visible} />
                    </div>
                    <h2>继续编辑</h2>
                    <div className="wb-tools">
                      {(["recent", "imported", "drafts"] as const).map(k => (
                        <button key={k} onClick={() => show(k)} aria-pressed={recent === k}>
                          {{ recent: "最近发布与修改", imported: "最近导入", drafts: "未完成草稿" }[k]}
                        </button>
                      ))}
                      {data.latest && (
                        <button onClick={() => library({ batch: data.latest! })}>
                          查看最近一批 <ArrowRight />
                        </button>
                      )}
                    </div>
                    {!entries.length && <p className="wb-muted">暂无记录</p>}
                    {entries.map(item => (
                      <button
                        className="wb-link"
                        key={item._id}
                        onClick={() =>
                          router.navigateIntent("edit", {
                            id: item._id.replace(/^drafts\./, ""),
                            type: item._type,
                          })
                        }
                      >
                        {item.image && (
                          <img alt="" loading="lazy" src={item.image + "?w=100&h=80&fit=crop&auto=format"} />
                        )}
                        <span className="wb-grow">
                          {item.title}
                          <small>
                            {kinds[item._type]} · {when(item._updatedAt)}
                          </small>
                        </span>
                        <ArrowRight />
                      </button>
                    ))}
                  </>
                )
              )}
            </>
          )}
        </Suspense>
      </main>
    </div>
  );
}
