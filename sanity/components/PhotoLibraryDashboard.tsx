import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPublishedId, useClient } from "sanity";
import { useRouter } from "sanity/router";
import { usePaneRouter } from "sanity/structure";
import { photoConditionLabel, photoConditionOptions, photoSubjectLabel, photoSubjectOptions } from "../photoTaxonomy";
import { addPhotoTags } from "./batchPhotoTags";
import { photoCriteria, photoPageQuery, libraryFacetsQuery, libraryFields, orientationLabels, type Orientation, type PhotoCursor } from "./photoPageQuery";
import { photoReferenceSourcesQuery, referenceSourceLabel, type PhotoReferenceSource } from "./photoReferenceSources";
import { usePhotoPages, useSearchTerm, type PhotoPage } from "./usePhotoPages";

type PhotoCard = PhotoCursor & {
  _rev: string;
  title: string;
  sourceFilename?: string;
  album?: { _id?: string; title?: string };
  subjects?: string[];
  conditions?: string[];
  altText?: string;
  spot?: string;
  place?: { _id?: string; title?: string };
  aiClassification?: {
    status?: "queued" | "processing" | "suggested" | "approved" | "error";
    subjects?: { value?: string; confidence?: number }[];
    conditions?: { value?: string; confidence?: number }[];
    primarySubject?: string;
    altText?: string;
    caption?: string;
    error?: string;
    generateStory?: boolean;
    prompt?: string;
    model?: string;
  };
  isHidden?: boolean;
  createdAt?: string;
  imageUrl?: string;
};
type Album = { _id: string; title: string; count: number };
type Selection = Pick<PhotoCard, "_id"> & { aiClassification?: { status?: string } };
type Facets = {
  albums: Album[]; places: string[]; total: number; unassigned: number;
  landscape: number; portrait: number; square: number;
};
const importedDateFormatter = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
function formatDate(value: string | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : importedDateFormatter.format(date);
}
function makeAlbumSlug(value: string) {
  const slug = value.normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return slug || `album-${Date.now().toString(36)}`;
}
function MultiSelect({ label, values, options, onToggle, color }: { label: string; values: string[]; options: { title: string; value: string }[]; onToggle: (value: string) => void; color: "blue" | "teal" }) {
  return <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
    <legend style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>{label}（可多选）</legend>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {options.map((option) => {
        const checked = values.includes(option.value);
        const active = color === "blue" ? { border: "#2563eb", background: "#dbeafe", text: "#1d4ed8" } : { border: "#0f766e", background: "#ccfbf1", text: "#0f766e" };
        return <button key={option.value} type="button" onClick={() => onToggle(option.value)} aria-pressed={checked} style={{ minHeight: 34, padding: "0 10px", border: `1px solid ${checked ? active.border : "#cbd5e1"}`, borderRadius: 999, background: checked ? active.background : "#fff", color: checked ? active.text : "#475569", cursor: "pointer" }}>{option.title}</button>;
      })}
    </div>
  </fieldset>;
}

export function PhotoLibraryDashboard() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const { navigate } = useRouter();
  const { groupIndex, routerPanesState, params, setParams } = usePaneRouter();

  const lastSelectedIdRef = useRef<string | undefined>(undefined);
  const [facets, setFacets] = useState<Facets>();
  const [facetVersion, setFacetVersion] = useState(0);
  const [facetError, setFacetError] = useState(false);
  const [selection, setSelection] = useState<Map<string, Selection>>(() => new Map());
  const [selecting, setSelecting] = useState(false);
  const selectRequest = useRef<AbortController | undefined>(undefined);
  const [isDeleting, setIsDeleting] = useState(false);
  const deleteCheck = useRef<AbortController | undefined>(undefined);
  const [isUpdatingVisibility, setIsUpdatingVisibility] = useState(false);
  const [isUpdatingClassification, setIsUpdatingClassification] = useState(false);
  const [isApplyingAi, setIsApplyingAi] = useState(false);
  const [isUpdatingAlbum, setIsUpdatingAlbum] = useState(false);
  const [search, setSearch] = useState("");
  const [subjectsFilter, setSubjectsFilter] = useState<string[]>([]);
  const [conditionsFilter, setConditionsFilter] = useState<string[]>([]);
  const [placesFilter, setPlacesFilter] = useState<string[]>([]);
  const [orientationFilter, setOrientationFilter] = useState<Orientation | "all">("all");
  const albumFilter = params?.album ?? "";
  const setAlbumFilter = (album: string) => setParams({ ...params, album: album || undefined });
  const [albumToAssign, setAlbumToAssign] = useState<string>("");
  const [batchSubjects, setBatchSubjects] = useState<string[]>([]);
  const [batchConditions, setBatchConditions] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<"createdAt" | "date" | "sortOrder">("createdAt");
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();

  const term = useSearchTerm(search);
  const waitingForSearch = search !== term;
  const criteria = useMemo(() => photoCriteria({
    search: term, album: albumFilter, places: placesFilter, subjects: subjectsFilter, conditions: conditionsFilter,
    orientation: orientationFilter === "all" ? undefined : orientationFilter,
  }, sortMode === "createdAt" ? "imported" : sortMode === "date" ? "captured" : "sortOrder"),
  [term, albumFilter, placesFilter, subjectsFilter, conditionsFilter, orientationFilter, sortMode]);

  const fetchPage = useCallback((cursor: PhotoCursor | undefined, signal: AbortSignal) => {
    const { query, params } = photoPageQuery(criteria, libraryFields, cursor);
    return client.fetch<PhotoPage<PhotoCard>>(query, params, { signal });
  }, [client, criteria]);
  const page = usePhotoPages(fetchPage);
  const filteredPhotos = page.rows;
  const isLoading = page.loading || waitingForSearch;
  // Selection belongs to the filter the editor sees, including text that has
  // been entered while the next server search is still being debounced.
  const selectionScope = useMemo(() => ({ criteria, search }), [criteria, search]);
  const view = useRef({ criteria, selectionScope, rows: page.rows, next: page.next });
  view.current = { criteria, selectionScope, rows: page.rows, next: page.next };

  useEffect(() => () => deleteCheck.current?.abort(), [selectionScope]);

  useEffect(() => {
    setSelection(new Map());
    lastSelectedIdRef.current = undefined;
    setSelecting(false);
    return () => selectRequest.current?.abort();
  }, [selectionScope]);
  useEffect(() => {
    const controller = new AbortController();
    setFacetError(false);
    client.fetch<Facets>(libraryFacetsQuery, {}, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setFacets(value); })
      .catch(() => { if (!controller.signal.aborted) setFacetError(true); });
    return () => controller.abort();
  }, [client, facetVersion]);

  const albums = facets?.albums ?? [];
  const placeOptions = useMemo(() => (facets?.places ?? []).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "zh-CN")).map(title => ({ title, value: title })), [facets]);
  const selectedPhotos = waitingForSearch ? [] : Array.from(selection.values());
  const allSelected = page.total > 0 && selectedPhotos.length === page.total;

  async function refreshChanged(ids: string[], facetsChanged = false) {
    if (facetsChanged) setFacetVersion(value => value + 1);
    const { criteria: current, rows } = view.current;
    const changed = new Set(ids);
    const visibleIds = rows.filter(row => changed.has(row._id)).map(row => row._id);
    let result: { rows: (Omit<PhotoCard, keyof PhotoCursor> & { _id: string })[]; total: number };
    try {
      result = await client.fetch<typeof result>(
        `{"rows": *[_id in $ids && ${current.where}]{_id, ${libraryFields}}, "total": count(*[${current.where}])}`,
        { ...current.params, ids: visibleIds }, { useCdn: false },
      );
    } catch {
      if (view.current.criteria === current) setError("照片列表更新失败，请点击刷新查看最新结果。");
      return;
    }
    if (view.current.criteria !== current) return;
    const updates = new Map(result.rows.map(row => [row._id, row]));
    const requested = new Set(visibleIds);
    page.setRows(previous => previous.flatMap(row => {
      if (!requested.has(row._id)) return [row];
      const updated = updates.get(row._id);
      return updated ? [{ ...row, ...updated }] : [];
    }));
    page.setTotal(result.total);
    if (result.total > 0 && rows.length > 0 && visibleIds.length === rows.length && !result.rows.length) {
      void view.current.next();
    }
  }

  const loadPhotos = () => {
    deleteCheck.current?.abort();
    setSelection(new Map());
    setError(undefined);
    setFacetVersion(value => value + 1);
    void page.reload();
  };
  const toggleValue = (setter: (update: (current: string[]) => string[]) => void, value: string) => setter((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);

  const openPhoto = (id: string) => {
    navigate({ panes: [...routerPanesState.slice(0, groupIndex + 1), [{ id: getPublishedId(id) }]] });
  };

  const selectPhoto = (id: string, event: React.MouseEvent<HTMLInputElement>) => {
    deleteCheck.current?.abort();
    const index = filteredPhotos.findIndex((photo) => photo._id === id);
    const anchorIndex = lastSelectedIdRef.current ? filteredPhotos.findIndex((photo) => photo._id === lastSelectedIdRef.current) : -1;
    if (event.shiftKey && index >= 0 && anchorIndex >= 0) {
      const start = Math.min(index, anchorIndex); const end = Math.max(index, anchorIndex);
      setSelection(current => {
        const next = new Map(current);
        for (const photo of filteredPhotos.slice(start, end + 1)) next.set(photo._id, photo);
        return next;
      });
    } else {
      const photo = filteredPhotos[index];
      if (photo) setSelection(current => {
        const next = new Map(current);
        if (next.has(id)) next.delete(id); else next.set(id, photo);
        return next;
      });
    }
    lastSelectedIdRef.current = id;
  };
  const toggleAll = async () => {
    deleteCheck.current?.abort();
    if (allSelected) { setSelection(new Map()); return; }
    if (filteredPhotos.length === page.total) {
      setSelection(new Map(filteredPhotos.map(photo => [photo._id, photo])));
      return;
    }
    const controller = new AbortController();
    selectRequest.current = controller;
    setSelecting(true);
    try {
      const matches = await client.fetch<Selection[]>(`*[${criteria.where}]{_id, aiClassification{status}}`,
        criteria.params, { signal: controller.signal });
      if (!controller.signal.aborted && view.current.selectionScope === selectionScope) {
        setSelection(new Map(matches.map(photo => [photo._id, photo])));
      }
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "无法选择全部匹配照片。");
    } finally {
      if (!controller.signal.aborted) setSelecting(false);
    }
  };

  const updateVisibility = async (isHidden: boolean) => {
    if (!selectedPhotos.length || !window.confirm(`确定${isHidden ? "隐藏" : "公开"}选中的 ${selectedPhotos.length} 张照片吗？`)) return;
    setIsUpdatingVisibility(true); setError(undefined); setMessage(undefined);
    try { let transaction = client.transaction(); selectedPhotos.forEach((photo) => { transaction = transaction.patch(photo._id, { set: { isHidden } }); }); await transaction.commit(); setMessage(`已${isHidden ? "隐藏" : "公开"} ${selectedPhotos.length} 张照片。`); setSelection(new Map()); await refreshChanged([...selection.keys()]); } catch (reason) { setError(reason instanceof Error ? reason.message : "更新照片状态失败，请稍后重试。"); } finally { setIsUpdatingVisibility(false); }
  };

  const addClassification = async () => {
    if (!selectedPhotos.length || (!batchSubjects.length && !batchConditions.length)) { setError("请先选择要添加的主体标签或时间 / 天气标签。"); return; }
    setIsUpdatingClassification(true); setError(undefined); setMessage(undefined);
    try {
      const ids = [...selection.keys()];
      const result = await addPhotoTags(client, ids, { subjects: batchSubjects, conditions: batchConditions });
      const sameScope = view.current.selectionScope === selectionScope;
      setMessage(`${sameScope ? "" : "对先前选择的照片，"}已新增标签 ${result.changed} 张，已有全部标签 ${result.existing} 张，超出上限 ${result.full} 张，失败 ${result.failed.length} 张。`);
      if (sameScope) {
        setSelection(new Map(result.failed.map(id => [id, selection.get(id)!])));
        if (!result.failed.length) { setBatchSubjects([]); setBatchConditions([]); }
      }
      await refreshChanged(ids);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "更新标签失败，请刷新后重试。");
    } finally { setIsUpdatingClassification(false); }
  };

  const applyAiSuggestions = async () => {
    const suggestions = selectedPhotos.filter((photo) => photo.aiClassification?.status === "suggested");
    if (!suggestions.length) { setError("选中的照片没有待确认的 AI 分类建议。"); return; }
    if (!window.confirm(`确定应用 ${suggestions.length} 张照片的 AI 建议吗？`)) return;
    const subjectValues = new Set<string>(photoSubjectOptions.map((option) => option.value)); const conditionValues = new Set<string>(photoConditionOptions.map((option) => option.value));
    setIsApplyingAi(true); setError(undefined); setMessage(undefined);
    try {
      const ids = suggestions.map(photo => photo._id);
      const latest = await client.fetch<PhotoCard[]>('*[_type == "photo" && _id in $ids && aiClassification.status == "suggested"]{_id, _rev, subjects, conditions, altText, aiClassification}', { ids }, { perspective: "raw" });
      const tx = client.transaction();
      for (const photo of latest) {
        const ai = photo.aiClassification!;
        const subjects = (ai.subjects ?? []).map(item => item.value).filter((v): v is string => !!v && subjectValues.has(v));
        const conditions = (ai.conditions ?? []).map(item => item.value).filter((v): v is string => !!v && conditionValues.has(v));
        tx.patch(photo._id, patch => patch.ifRevisionId(photo._rev).set({
          subjects: Array.from(new Set([...(photo.subjects ?? []), ...subjects])).slice(0, 5),
          conditions: Array.from(new Set([...(photo.conditions ?? []), ...conditions])).slice(0, 4),
          ...(ai.primarySubject && subjectValues.has(ai.primarySubject) ? { primarySubject: ai.primarySubject } : {}),
          ...(!photo.altText && ai.altText ? { altText: ai.altText.slice(0, 160) } : {}),
          "aiClassification.status": "approved",
        }));
      }
      if (latest.length) await tx.commit();
      setMessage(`已应用 ${latest.length} 张照片的 AI 建议。`);
      setSelection(new Map());
      await refreshChanged(ids);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "应用 AI 建议失败，请重试。"); }
    finally { setIsApplyingAi(false); }
  };

  const createAlbum = async () => {
    const title = window.prompt("请输入新相册名称")?.trim();
    if (!title) return;
    const existing = albums.find((album) => album.title === title);
    if (existing) { setAlbumToAssign(existing._id); setMessage(`已选择已有相册“${title}”。`); return; }
    setIsUpdatingAlbum(true); setError(undefined); setMessage(undefined);
    try {
      const existingId = await client.fetch<string | null>(`*[_type == "album" && title == $title][0]._id`, { title });
      const created = existingId ? { _id: existingId } : await client.create({ _type: "album", title, slug: { _type: "slug", current: makeAlbumSlug(title) }, isVisible: true, sortOrder: 100 });
      setFacetVersion(value => value + 1);
      setAlbumToAssign(created._id);
      setMessage(`已创建相册“${title}”，请选择照片后点击“加入相册”。`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "新建相册失败，请稍后重试。"); }
    finally { setIsUpdatingAlbum(false); }
  };

  const updateAlbum = async () => {
    if (!selectedPhotos.length) { setError("请先选择照片。"); return; }
    setIsUpdatingAlbum(true); setError(undefined); setMessage(undefined);
    try {
      let transaction = client.transaction();
      selectedPhotos.forEach((photo) => { transaction = albumToAssign ? transaction.patch(photo._id, { set: { album: { _type: "reference", _ref: albumToAssign } } }) : transaction.patch(photo._id, { unset: ["album"] }); });
      await transaction.commit();
      const title = albums.find((album) => album._id === albumToAssign)?.title;
      setMessage(albumToAssign ? `已将 ${selectedPhotos.length} 张照片加入“${title || "所选相册"}”。` : `已将 ${selectedPhotos.length} 张照片移出相册。`);
      setSelection(new Map());
      await refreshChanged([...selection.keys()], true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "更新相册归属失败，请稍后重试。"); }
    finally { setIsUpdatingAlbum(false); }
  };

  const deletePhotos = async (ids: string[], label: string) => {
    if (!ids.length) return;
    const scope = view.current.selectionScope;
    deleteCheck.current?.abort();
    const controller = new AbortController();
    deleteCheck.current = controller;
    let writeStarted = false;
    setIsDeleting(true); setError(undefined); setMessage(undefined);
    try {
      const blocking = await client.fetch<PhotoReferenceSource[]>(photoReferenceSourcesQuery, { ids }, {
        perspective: "raw", useCdn: false, signal: controller.signal,
      });
      if (controller.signal.aborted || view.current.selectionScope !== scope) return;
      if (blocking.length) {
        const sources = [...new Set(blocking.map(referenceSourceLabel))];
        setError(`所选照片仍被${sources.join("、")}引用，请先移除引用后再删除。`);
        return;
      }
      if (!window.confirm(`确定删除${label}吗？删除后照片文档将无法恢复。`)) {
        setMessage("已取消删除。");
        return;
      }
      let transaction = client.transaction();
      for (const id of ids) transaction = transaction.delete(id);
      writeStarted = true;
      await transaction.commit();
      setMessage(`已删除${label}。`);
      setSelection(new Map());
      await refreshChanged(ids, true);
    } catch (reason) {
      if (writeStarted || !controller.signal.aborted) setError(reason instanceof Error ? reason.message : "无法删除照片，请稍后重试。");
    } finally {
      if (deleteCheck.current === controller) {
        deleteCheck.current = undefined;
        setIsDeleting(false);
      }
    }
  };

  const deleteSelected = () => deletePhotos([...selection.keys()], `选中的 ${selection.size} 张照片`);
  const deleteOne = (photo: PhotoCard) => {
    setSelection(new Map([[photo._id, photo]]));
    return deletePhotos([photo._id], `“${photo.title || photo.sourceFilename || "未命名照片"}”`);
  };

  const retryAi = async (photo: PhotoCard) => { if (photo.aiClassification?.status !== "error") return; setError(undefined); setMessage(undefined); try { await client.patch(photo._id).set({ "aiClassification.status": "queued" }).unset(["aiClassification.error"]).commit(); setMessage(`已重新提交“${photo.title}”的 AI 处理。`); await refreshChanged([photo._id]); } catch (reason) { setError(reason instanceof Error ? reason.message : "重新提交 AI 处理失败，请稍后重试。"); } };

  const busy = waitingForSearch || selecting || isDeleting || isUpdatingVisibility || isUpdatingClassification || isApplyingAi || isUpdatingAlbum;
  return <main style={{ maxWidth: 1180, padding: 24, color: "#1f2937" }}>
    <header style={{ marginBottom: 20 }}><p style={{ margin: "0 0 6px", color: "#6b7280", fontSize: 13, fontWeight: 600 }}>照片库</p><h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.2 }}>全部照片</h1><p style={{ margin: "10px 0 0", color: "#4b5563", lineHeight: 1.5 }}>使用相册、主体、时间 / 天气和地点标签查找照片。普通点击即可连续多选，按住 Shift 可追加选择一段照片。未指定相册的照片会显示在「未分配相册」。</p></header>
    <section aria-label="相册筛选" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: 12, border: "1px solid #e2e8f0", borderRadius: 9, marginBottom: 18, background: "#fff" }}><strong style={{ marginRight: 4, fontSize: 13, color: "#475569" }}>按相册查看</strong><button type="button" onClick={() => setAlbumFilter("")} aria-pressed={!albumFilter} style={{ minHeight: 36, border: `1px solid ${!albumFilter ? "#2563eb" : "#cbd5e1"}`, borderRadius: 999, padding: "0 12px", background: !albumFilter ? "#dbeafe" : "#fff", color: !albumFilter ? "#1d4ed8" : "#475569", cursor: "pointer" }}>全部相册（{facets?.total ?? "…"}）</button>{albums.map((album) => <button type="button" key={album._id} onClick={() => setAlbumFilter(album._id)} aria-pressed={albumFilter === album._id} style={{ minHeight: 36, border: `1px solid ${albumFilter === album._id ? "#0f766e" : "#cbd5e1"}`, borderRadius: 999, padding: "0 12px", background: albumFilter === album._id ? "#ccfbf1" : "#fff", color: albumFilter === album._id ? "#0f766e" : "#475569", cursor: "pointer" }}>{album.title}（{album.count}）</button>)}<button type="button" onClick={() => setAlbumFilter("unassigned")} aria-pressed={albumFilter === "unassigned"} style={{ minHeight: 36, border: `1px solid ${albumFilter === "unassigned" ? "#8a4b00" : "#cbd5e1"}`, borderRadius: 999, padding: "0 12px", background: albumFilter === "unassigned" ? "#fff8eb" : "#fff", color: albumFilter === "unassigned" ? "#8a4b00" : "#475569", cursor: "pointer" }}>未分配相册（{facets?.unassigned ?? "…"}）</button></section>
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 18 }}><label style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, cursor: filteredPhotos.length ? "pointer" : "default" }}><input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={!filteredPhotos.length || busy} style={{ width: 18, height: 18 }} /><span>全选</span></label><span style={{ color: "#64748b", fontSize: 14 }}>显示 {filteredPhotos.length} / 匹配 {page.total} 张，已选 {selectedPhotos.length} 张</span>{selectedPhotos.some((photo) => photo.aiClassification?.status === "suggested") ? <button type="button" onClick={() => void applyAiSuggestions()} disabled={busy} style={{ minHeight: 44, border: "1px solid #c4b5fd", borderRadius: 6, padding: "0 13px", background: "#f5f3ff", color: "#6d28d9", fontWeight: 700 }}>应用已有 AI 建议</button> : null}<button type="button" onClick={() => void updateVisibility(false)} disabled={!selectedPhotos.length || busy} style={{ minHeight: 44, border: "1px solid #b7dfc5", borderRadius: 6, padding: "0 13px", background: "#f1fbf4", color: "#136c3a", fontWeight: 700 }}>批量公开</button><button type="button" onClick={() => void updateVisibility(true)} disabled={!selectedPhotos.length || busy} style={{ minHeight: 44, border: "1px solid #f2cf8f", borderRadius: 6, padding: "0 13px", background: "#fff8eb", color: "#8a4b00", fontWeight: 700 }}>批量隐藏</button><button type="button" onClick={() => void deleteSelected()} disabled={!selectedPhotos.length || busy} style={{ minHeight: 44, border: 0, borderRadius: 6, padding: "0 15px", background: !selectedPhotos.length || busy ? "#cbd5e1" : "#b42318", color: "#fff", fontWeight: 700 }}>{isDeleting ? "正在删除…" : `删除已选 (${selectedPhotos.length})`}</button><button type="button" onClick={loadPhotos} disabled={isLoading || busy} style={{ minHeight: 44, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 15px", background: "#fff", color: "#334155", fontWeight: 600 }}>刷新</button></div>
    <section style={{ display: "grid", gap: 14, padding: 14, border: "1px solid #e2e8f0", borderRadius: 9, marginBottom: 18, background: "#f8fafc" }}><label style={{ display: "grid", gap: 5, fontSize: 12, color: "#64748b" }}>搜索标题、文件名或具体拍摄点<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="例如：破边洲、海边、IMG_、横拍" style={{ minHeight: 40, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 10px", fontSize: 14, background: "#fff" }} /></label><label style={{ display: "grid", gap: 5, fontSize: 12, color: "#64748b" }}>相册<select value={albumFilter} onChange={(event) => setAlbumFilter(event.target.value)} style={{ minHeight: 40, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 10px", background: "#fff", fontSize: 14 }}><option value="">全部相册</option><option value="unassigned">未分配相册</option>{albums.map((album) => <option key={album._id} value={album._id}>{album.title}（{album.count}）</option>)}</select></label><fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend style={{ fontSize: 12, color: "#64748b", marginBottom: 6 }}>构图方向</legend><div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>{(["all", "landscape", "portrait", "square"] as (Orientation | "all")[]).map((value) => { const active = orientationFilter === value; const count = (value === "all" ? facets?.total : facets?.[value]) ?? "…"; return <button key={value} type="button" onClick={() => setOrientationFilter(value)} aria-pressed={active} style={{ minHeight: 34, padding: "0 11px", border: `1px solid ${active ? "#2563eb" : "#cbd5e1"}`, borderRadius: 999, background: active ? "#dbeafe" : "#fff", color: active ? "#1d4ed8" : "#475569", cursor: "pointer" }}>{value === "all" ? "全部" : orientationLabels[value]}（{count}）</button>; })}</div></fieldset><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}><MultiSelect label="主体" values={subjectsFilter} options={photoSubjectOptions as unknown as { title: string; value: string }[]} onToggle={(value) => toggleValue(setSubjectsFilter, value)} color="blue" /><MultiSelect label="时间 / 天气" values={conditionsFilter} options={photoConditionOptions as unknown as { title: string; value: string }[]} onToggle={(value) => toggleValue(setConditionsFilter, value)} color="teal" /><MultiSelect label="地点" values={placesFilter} options={placeOptions} onToggle={(value) => toggleValue(setPlacesFilter, value)} color="blue" /></div><label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#64748b" }}>排序<select value={sortMode} onChange={(event) => setSortMode(event.target.value as typeof sortMode)} style={{ minHeight: 36, border: "1px solid #cbd5e1", borderRadius: 6, padding: "0 8px", background: "#fff" }}><option value="createdAt">最近导入</option><option value="date">拍摄日期</option><option value="sortOrder">排序值</option></select></label></section>
    {error ? <div style={{ border: "1px solid #f2b8b5", background: "#fff5f5", borderRadius: 7, padding: 12, color: "#a5281b", marginBottom: 16 }}>{error}</div> : null}{message ? <div style={{ border: "1px solid #b7dfc5", background: "#f1fbf4", borderRadius: 7, padding: 12, color: "#136c3a", marginBottom: 16 }}>{message}</div> : null}
    {selectedPhotos.length ? <section style={{ display: "grid", gap: 12, marginBottom: 18, padding: 16, border: "1px solid #99f6e4", borderRadius: 9, background: "#f0fdfa" }}><div><strong>批量管理相册</strong><span style={{ display: "block", marginTop: 4, color: "#475569", fontSize: 13 }}>选择照片后，可以一次加入相册或移出相册。</span></div><div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}><select value={albumToAssign} onChange={(event) => setAlbumToAssign(event.target.value)} disabled={busy} style={{ flex: "1 1 240px", minHeight: 40, border: "1px solid #99f6e4", borderRadius: 6, padding: "0 10px", background: "#fff" }}><option value="">移出相册</option>{albums.map((album) => <option key={album._id} value={album._id}>{album.title}</option>)}</select><button type="button" onClick={() => void updateAlbum()} disabled={busy || !albumToAssign} style={{ minHeight: 40, border: 0, borderRadius: 6, padding: "0 14px", background: busy || !albumToAssign ? "#cbd5e1" : "#0f766e", color: "#fff", fontWeight: 700 }}>加入相册</button><button type="button" onClick={() => void updateAlbum()} disabled={busy || Boolean(albumToAssign)} style={{ minHeight: 40, border: "1px solid #0f766e", borderRadius: 6, padding: "0 14px", background: busy || albumToAssign ? "#fff" : "#ccfbf1", color: "#0f766e", fontWeight: 700 }}>移出相册</button><button type="button" onClick={() => void createAlbum()} disabled={busy} style={{ minHeight: 40, border: "1px solid #2563eb", borderRadius: 6, padding: "0 14px", background: "#eff6ff", color: "#1d4ed8", fontWeight: 700 }}>新建相册</button></div></section> : null}{selectedPhotos.length ? <section style={{ display: "grid", gap: 12, marginBottom: 18, padding: 16, border: "1px solid #bfdbfe", borderRadius: 9, background: "#eff6ff" }}><div><strong>批量添加标签</strong><span style={{ display: "block", marginTop: 4, color: "#475569", fontSize: 13 }}>会把选中的标签追加到已选照片，不会覆盖已有标签。</span></div><MultiSelect label="主体" values={batchSubjects} options={photoSubjectOptions as unknown as { title: string; value: string }[]} onToggle={(value) => toggleValue(setBatchSubjects, value)} color="blue" /><MultiSelect label="时间 / 天气" values={batchConditions} options={photoConditionOptions as unknown as { title: string; value: string }[]} onToggle={(value) => toggleValue(setBatchConditions, value)} color="teal" /><button type="button" onClick={() => void addClassification()} disabled={isUpdatingClassification || (!batchSubjects.length && !batchConditions.length)} style={{ justifySelf: "start", minHeight: 40, border: 0, borderRadius: 6, padding: "0 14px", background: isUpdatingClassification || (!batchSubjects.length && !batchConditions.length) ? "#cbd5e1" : "#1d4ed8", color: "#fff", fontWeight: 700 }}>{isUpdatingClassification ? "正在保存…" : "应用到已选照片"}</button></section> : null}
    {isLoading ? <p style={{ color: "#64748b" }}>正在读取照片…</p> : null}{!isLoading && !page.error && facets?.total === 0 ? <p style={{ color: "#64748b" }}>还没有照片。</p> : null}{!isLoading && !page.error && facets?.total !== 0 && !page.total && !filteredPhotos.length ? <p style={{ color: "#64748b" }}>没有符合当前标签或搜索条件的照片。</p> : null}
    <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>{filteredPhotos.map((photo) => { const selected = selection.has(photo._id); const labels = [photo.album?.title ? `相册：${photo.album.title}` : "未分配相册", photo.subjects?.map((subject) => photoSubjectLabel[subject] ?? subject).join("、"), photo.conditions?.map((condition) => photoConditionLabel[condition] ?? condition).join("、"), photo.place?.title, photo.spot, formatDate(photo.createdAt)].filter(Boolean).join(" · "); return <article key={photo._id} style={{ border: `1px solid ${selected ? "#2563eb" : "#e5e7eb"}`, borderRadius: 9, overflow: "hidden", background: "#fff", boxShadow: selected ? "0 0 0 2px #bfdbfe" : "none" }}><button type="button" onClick={() => openPhoto(photo._id)} aria-label={`编辑${photo.title || photo.sourceFilename || "未命名照片"}`} style={{ display: "block", width: "100%", padding: 0, border: 0, background: "#eef2f5", cursor: "pointer", textAlign: "left" }}>{photo.imageUrl ? <img loading="lazy" decoding="async" src={`${photo.imageUrl}?w=640&q=80&auto=format`} alt={photo.altText || ""} style={{ display: "block", width: "100%", aspectRatio: "4 / 3", objectFit: "contain", background: "#eef2f5" }} /> : <div style={{ display: "grid", placeItems: "center", width: "100%", aspectRatio: "4 / 3", background: "#f1f5f9", color: "#94a3b8" }}>无图片</div>}</button><div style={{ padding: 11 }}><label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}><input type="checkbox" checked={selected} onClick={(event) => selectPhoto(photo._id, event)} onChange={() => undefined} disabled={busy} style={{ width: 18, height: 18, marginTop: 2, flex: "0 0 auto" }} /><span style={{ minWidth: 0 }}><strong style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{photo.title || photo.sourceFilename || "未命名照片"}</strong><span style={{ display: "block", marginTop: 4, color: labels ? "#64748b" : "#8a4b00", fontSize: 12 }}>{labels || "等待 AI 标签"}</span></span></label><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 9 }}><span style={{ color: photo.isHidden ? "#8a4b00" : "#136c3a", fontSize: 12 }}>{photo.isHidden ? "已隐藏" : "公开"}{photo.aiClassification?.status === "queued" || photo.aiClassification?.status === "processing" ? " · AI处理中" : photo.aiClassification?.status === "error" ? " · AI失败" : ""}</span><div style={{ display: "flex", gap: 4 }}>{photo.aiClassification?.status === "error" ? <button type="button" onClick={() => void retryAi(photo)} disabled={busy} style={{ minHeight: 36, border: 0, borderRadius: 5, padding: "0 7px", background: "transparent", color: "#1d4ed8", cursor: busy ? "default" : "pointer" }}>重试 AI</button> : null}<button type="button" onClick={() => void deleteOne(photo)} disabled={busy} style={{ minHeight: 36, border: 0, borderRadius: 5, padding: "0 9px", background: "transparent", color: "#b42318", cursor: busy ? "default" : "pointer" }}>删除</button></div></div></div></article>; })}</section>
    {facetError && <p role="alert">筛选选项读取失败。<button type="button" onClick={() => setFacetVersion(v => v + 1)}>重试筛选选项</button></p>}
    {page.error && <p role="alert">{page.error} <button type="button" onClick={page.retry}>重试读取照片</button></p>}
    {page.more && <button type="button" disabled={busy || isLoading} onClick={page.next}>加载更多照片</button>}
  </main>;
}
