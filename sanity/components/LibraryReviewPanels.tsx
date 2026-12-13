import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PhotoEdits, VisibilityRow } from "./libraryChanges";
import { findSimilar, pickLabels, pickShortcut, type ReviewPhoto } from "./libraryReview";
import { referenceSourceLabel } from "./photoReferenceSources";

type Edit = (ids: string[], values: PhotoEdits) => void;

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog className="ql-dialog" ref={ref} aria-label={title} onCancel={onClose}
    onKeyDown={event => event.stopPropagation()}>
    <header className="ql-row"><h2>{title}</h2>
      <button type="button" onClick={onClose}>关闭</button></header>
    {children}
  </dialog>;
}

export function RatingBar({ rating, onChange, disabled }: {
  rating?: number; onChange: (next: number | null) => void; disabled: boolean;
}) {
  return <div className="ql-rating" role="group" aria-label="星级">
    {[1, 2, 3, 4, 5].map(star => <button type="button" key={star} disabled={disabled}
      aria-label={star + " 星"} aria-pressed={rating === star} title={star + " 星"}
      onClick={() => onChange(star)}>{(rating ?? 0) >= star ? "★" : "☆"}</button>)}
    <button type="button" disabled={disabled} onClick={() => onChange(null)} aria-label="清除星级" title="清除星级">×</button>
  </div>;
}

export function PickBar({ value, onChange, disabled }: {
  value?: string; onChange: (next: string | null) => void; disabled: boolean;
}) {
  return <div className="ql-group" role="group" aria-label="选片标记">
    {Object.entries(pickLabels).map(([key, label]) => <button type="button" key={key} disabled={disabled}
      aria-pressed={key === value} onClick={() => onChange(key)}>{label}</button>)}
    <button type="button" disabled={disabled} aria-label="清除选片标记" onClick={() => onChange(null)}>清除标记</button>
  </div>;
}

export function ComparePhotos({ rows, edit, busy, onClose, feedback }: {
  rows: ReviewPhoto[]; edit: Edit; busy: boolean; onClose: () => void; feedback?: string;
}) {
  const [zoom, setZoom] = useState(false);
  const [point, setPoint] = useState("50% 50%");
  const [current, setCurrent] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  return <Modal title={"并排比较 · " + rows.length + " 张"} onClose={onClose}>
    <div className="ql-row">
      <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? "还原" : "同步放大 2 倍"}</button>
      <small>移动指针或轻点放大区域同步查看。选中照片后，按 0–5 评级，P 精选、U 待定、X 淘汰。</small>
    </div>
    <div className="ql-compare" data-count={rows.length} onKeyDown={event => {
      const action = pickShortcut(event.key);
      if (busy || !action || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      event.preventDefault();
      edit([rows[current]._id], action);
    }}>
      {rows.map((row, index) => <article key={row._id} aria-current={current === index}
        onFocus={() => setCurrent(index)} onPointerDown={() => setCurrent(index)}>
        <button type="button" className="ql-zoom" onClick={() => setCurrent(index)}
          onPointerMove={event => {
            if (!zoom) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            setPoint((event.clientX - bounds.left) / bounds.width * 100 + "% " + (event.clientY - bounds.top) / bounds.height * 100 + "%");
          }}
          onPointerDown={event => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setPoint((event.clientX - bounds.left) / bounds.width * 100 + "% " + (event.clientY - bounds.top) / bounds.height * 100 + "%");
          }}>
          {row.imageUrl && !failed.includes(row._id)
            ? <img src={row.imageUrl + (zoom ? "?w=2200&q=88&auto=format" : "?w=1120&q=83&auto=format")}
              alt={row.title || row.sourceFilename || "选中照片"} onError={() => setFailed(old => [...old, row._id])}
              style={{ transformOrigin: point, transform: zoom ? "scale(2)" : "none" }} /> : "无法读取照片"}
        </button>
        <strong>{row.title || row.sourceFilename}</strong>
        <small>{[row.date, row.camera, row.focalLength].filter(Boolean).join(" · ") || "缺少拍摄参数"}</small>
        <RatingBar rating={row.rating} disabled={busy} onChange={rating => edit([row._id], { rating })} />
        <PickBar value={row.pickStatus} disabled={busy} onChange={pickStatus => edit([row._id], { pickStatus })} />
      </article>)}
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </Modal>;
}

export function VisibilityReview({ rows, hide, onConfirm, onClose }: {
  rows: VisibilityRow[]; hide: boolean; onConfirm: (rows: VisibilityRow[]) => void; onClose: () => void;
}) {
  const pending = rows.filter(row => !!row.isHidden !== hide);
  const used = pending.filter(row => row.sources.length);
  const free = pending.filter(row => !row.sources.length);
  const action = hide ? "隐藏" : "公开";
  return <Modal title={"批量" + action + "前检查"} onClose={onClose}>
    <p>共选中 {rows.length} 张，将{action} {pending.length} 张。其中 {used.length} 张仍有文档引用（含草稿）。</p>
    {!!used.length && <>
      <p>{hide ? "隐藏可能使页面缺图、手记消失或启用备用封面。" : "公开后，已有引用可能使照片重新出现在网站。"}</p>
      <ul className="ql-impact">{used.map(row => <li key={row._id}>
        <strong>{row.title || row._id}</strong> · {[...new Set(row.sources.map(referenceSourceLabel))].join("、")}
      </li>)}</ul>
    </>}
    <div className="ql-row">
      <button type="button" onClick={onClose}>取消</button>
      {used.length > 0 && free.length > 0 && <button type="button" className="ql-primary" onClick={() => onConfirm(free)}>
        仅{action}未引用的 {free.length} 张
      </button>}
      <button type="button" className={used.length ? "ql-danger" : "ql-primary"} disabled={!pending.length}
        onClick={() => onConfirm(pending)}>确认{action} {pending.length} 张</button>
    </div>
  </Modal>;
}

export function SimilarPhotos({ rows, onChoose, onClose }: {
  rows: ReviewPhoto[]; onChoose: (ids: string[], compare: boolean) => void; onClose: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof findSimilar>>>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    findSimilar(rows, controller.signal, setProgress).then(value => {
      if (!controller.signal.aborted) setResult(value);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [rows]);
  const byId = new Map(rows.map(row => [row._id, row]));
  return <Modal title="相似照片" onClose={onClose}>
    <p>在已加载的 {rows.length} 张中按缩略图明暗、颜色和重复资源分组。结果仅供选片，不会自动改动照片。</p>
    <div role="status">{error ? "无法比较缩略图，请稍后重试。" : result ?
      "找到 " + result.groups.length + " 组相似照片。" +
        (result.unreadable ? result.unreadable + " 张缩略图不可用，只检查重复资源。" : "")
      : "已分析 " + progress + " 个图片资源…"}</div>
    {result?.groups.map((ids, i) => <section className="ql-similar" key={ids[0]}>
      <div className="ql-row"><strong>第 {i + 1} 组 · {ids.length} 张</strong>
        <button type="button" onClick={() => onChoose(ids, false)}>选中这组</button>
        <button type="button" onClick={() => onChoose(ids.slice(0, 4), true)}>
          {ids.length > 4 ? "比较前 4 张" : "并排比较"}</button>
      </div>
      <div className="ql-row">{ids.map(id => <img key={id} alt={byId.get(id)?.title || "相似照片"}
        loading="lazy" src={byId.get(id)?.imageUrl + "?w=220&auto=format"} />)}</div>
    </section>)}
  </Modal>;
}
