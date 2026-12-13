import { useState, useEffect, useMemo } from "react";
import { getPublishedId, useClient } from "sanity";
import type { UserViewComponent } from "sanity/structure";
import { versionDiff, snapshot, restoreFields, type Snapshot } from "./versionHistory";
import "./workbench.css";

type Entry = Omit<Snapshot, "body"> & { _rev: string };
const Panel: UserViewComponent = ({ document: doc, documentId, schemaType }) => {
  const id = getPublishedId(documentId);
  const client = useClient({ apiVersion: "2025-02-19" });
  const [name, rename] = useState("");
  const [records, read] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, status] = useState("");
  const [tick, refresh] = useState(0);
  const [selected, choose] = useState<Snapshot>();
  const [labels, label] = useState<Record<string, string>>({});
  const current = doc.draft || doc.published;
  const diff = useMemo(() => versionDiff(doc.published || {}, doc.displayed), [doc.published, doc.displayed]);
  const comparison = useMemo(
    () => (selected && current ? versionDiff(current, restoreFields(selected, id, current).set) : undefined),
    [selected, id, current]
  );
  const fields = new Map(
    ("fields" in schemaType && Array.isArray(schemaType.fields) ? schemaType.fields : []).map(f => [
      f.name,
      f.type?.title || f.name,
    ])
  );
  useEffect(() => {
    const ac = new AbortController();
    client
      .fetch<Entry[]>(
        `*[_type=="gallerySnapshot" && _id in path("drafts.**") && sourceId==$id]
      | order(_createdAt desc){_id,_rev,label,_createdAt,sourceType,sourceId}`,
        { id },
        { perspective: "raw", useCdn: false, signal: ac.signal }
      )
      .then(r => {
        if (!ac.signal.aborted) read(r);
      })
      .catch(() => {
        if (!ac.signal.aborted) status("未能读取版本列表，请刷新。");
      });
    return () => ac.abort();
  }, [client, id, tick]);
  useEffect(() => {
    const ac = new AbortController();
    const ids = [...new Set([diff, comparison].flatMap(x => (x ? [...x.added, ...x.removed, ...x.moved] : [])))];
    if (ids.length)
      client
        .fetch<{ _id: string; title: string }[]>(
          '*[_id in $ids]{_id,"title":coalesce(title,sourceFilename,_id)}',
          { ids },
          { perspective: "drafts", signal: ac.signal }
        )
        .then(r => {
          if (!ac.signal.aborted) label(Object.fromEntries(r.map(v => [v._id, v.title])));
        })
        .catch(() => {});
    return () => ac.abort();
  }, [client, diff, comparison]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    status("");
    try {
      await fn();
    } catch {
      status("操作未完成。请核对编辑权限、草稿是否已保存或是否有并发改动。");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!current || !name.trim()) return;
    await client.create(snapshot(id, current, name));
    rename("");
    refresh(n => n + 1);
    status("已保存当前编排，线上内容未改变。");
  }
  async function inspect(record: Entry) {
    const version = await client.getDocument<Snapshot>(record._id);
    if (!version || !current) throw Error();
    restoreFields(version, id, current);
    choose(version);
  }
  async function restore() {
    if (!selected || !current || !window.confirm("将自动备份当前编排，并把选中版本恢复到草稿。确认继续？"))
      return;
    const fresh = await client.getDocument(current._id);
    if (!fresh || fresh._rev !== current._rev) throw Error();
    const { set, unset } = restoreFields(selected, id, current);
    const tx = client
      .transaction()
      .create(snapshot(id, current, "恢复前 · " + new Date().toLocaleString("zh-CN")));
    if (doc.draft) {
      tx.patch(doc.draft._id, p => {
        const patch = p.ifRevisionId(current._rev).set(set);
        return unset.length ? patch.unset(unset) : patch;
      });
    } else tx.create({ ...set, _id: "drafts." + id, _type: current._type });
    await tx.commit();
    choose(undefined);
    refresh(n => n + 1);
    status("版本已恢复到草稿。请预览并检查引用后再发布。");
  }
  function summary(change: ReturnType<typeof versionDiff>) {
    return (
      <div className="wb-box">
        <b>
          {change.fields.length ? "修改了 " + change.fields.map(f => fields.get(f) || f).join("、") : "内容相同"}
        </b>
        {(
          [
            ["新增", change.added],
            ["移除", change.removed],
            ["顺序变动", change.moved],
          ] as const
        ).map(([title, ids]) =>
          ids.length ? (
            <p key={title}>
              {title} {ids.length} 处 · {ids.map(v => labels[v] || v).join("、")}
            </p>
          ) : null
        )}
      </div>
    );
  }
  return (
    <div className="wb-shell">
      <div className="wb">
        <h2>已发布版本与当前编辑的差异</h2>
        {summary(diff)}
        {diff.fields.map(k => {
          const a = doc.published?.[k],
            b = doc.displayed[k];
          return [a, b].every(v => v == null || typeof v !== "object") ? (
            <p key={k}>
              {fields.get(k) || k} · {String(a ?? "未设置")} → {String(b ?? "未设置")}
            </p>
          ) : null;
        })}
        <p className="wb-muted">比较文档中的直接引用。自动选片随图库变化，请结合草稿预览确认。</p>
        <h2>保存编排</h2>
        <p>版本保存在当前数据集的私有草稿中，包含文字、展示设置和引用顺序，不复制图片文件。</p>
        <div className="wb-tools">
          <input
            aria-label="版本名称"
            placeholder="如 春季首页"
            value={name}
            maxLength={64}
            onChange={e => rename(e.target.value)}
          />
          <button className="primary" disabled={!current || busy || !name.trim()} onClick={() => void run(save)}>
            保存版本
          </button>
          <button disabled={busy} onClick={() => refresh(n => n + 1)}>
            刷新
          </button>
        </div>
        <p role="status">{message}</p>
        {selected && comparison && (
          <>
            <h3>恢复「{selected.label}」后</h3>
            {summary(comparison)}
            <button
              className="primary"
              disabled={busy || !comparison.fields.length}
              onClick={() => void run(restore)}
            >
              恢复到草稿
            </button>
          </>
        )}
        {records.map(v => (
          <button
            key={v._id}
            className="wb-link"
            disabled={busy || !current}
            onClick={() => void run(() => inspect(v))}
          >
            <span className="wb-grow">
              {v.label}
              <small>{new Date(v._createdAt).toLocaleString("zh-CN")}</small>
            </span>
            比较
          </button>
        ))}
      </div>
    </div>
  );
};
export default Panel;
