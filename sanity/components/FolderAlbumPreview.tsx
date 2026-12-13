import { folderIssue, matchingAlbums, type FolderPlan, type ImportAlbum } from "./folderAlbums";

export function FolderAlbumPreview({ plan, albums, count, busy, loading, onChange, onCancel }: {
  plan: FolderPlan; albums: ImportAlbum[]; count: number; busy: boolean; loading: boolean;
  onChange: (plan: FolderPlan) => void; onCancel: () => void;
}) {
  const matches = matchingAlbums(albums, plan.source);
  const issue = folderIssue(plan, albums);
  return <fieldset disabled={busy} style={{ display: "grid", gap: 10, padding: 16, border: "1px solid var(--gi-line, #cbd5e1)", borderRadius: 8 }}>
    <legend>文件夹《{plan.source}》 · {count} 张待导入</legend>
    {loading ? <span role="status">正在核对相册名称…</span> : <>
      {matches.map((album) => <div key={album._id}>
        已有相册《{album.title}》 · {album.count} 张照片
        {album._id.startsWith("drafts.") ? "（草稿）" : album.isVisible === false ? "（已隐藏）" : ""}
        {!album._id.startsWith("drafts.") && <button type="button" aria-pressed={plan.albumId === album._id}
          onClick={() => onChange({ ...plan, mode: "merge", title: album.title, albumId: album._id })}>归入已有相册</button>}
      </div>)}
      {(matches.length > 0 || issue || plan.mode === "merge") && plan.mode !== "rename" && <div><button type="button"
        onClick={() => onChange({ ...plan, mode: "rename", title: plan.source, albumId: undefined })}>换个名字新建</button></div>}
      {plan.mode === "rename" && <label>新相册名称 <input autoFocus value={plan.title}
        onChange={(event) => onChange({ ...plan, title: event.target.value })} /></label>}
      <strong role="status">{issue || (plan.mode === "merge" ? `将归入相册《${plan.title}》` : `将新建相册《${plan.title.trim()}》`)}</strong>
    </>}
    <div><button type="button" onClick={onCancel}>取消本次文件夹导入</button></div>
  </fieldset>;
}
