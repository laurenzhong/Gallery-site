import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPublishedId, useClient, useCurrentUser } from "sanity";
import { useRouter } from "sanity/router";
import { usePaneRouter } from "sanity/structure";
import { photoConditionLabel, photoConditionOptions, photoSubjectLabel, photoSubjectOptions } from "../photoTaxonomy";
import { ComparePhotos, PickBar, RatingBar, SimilarPhotos, VisibilityReview } from "./LibraryReviewPanels";
import { changePhotos, reviewVisibility, type LibraryChange, type LibraryEntry, type PhotoEdits, type VisibilityRow } from "./libraryChanges";
import { aiLabels, colorFamily, colorLabels, missingLabels, pickLabels, pickShortcut, selectionRange, type ReviewPhoto } from "./libraryReview";
import { writeLibrarySelection } from "./librarySelection";
import { useLibraryHistory, type SmartAlbum } from "./useLibraryHistory";
import { libraryPaletteQuery, type LibraryFilters } from "./photoPageQuery";
import "./photoLibrary.css";
import { addPhotoTags } from "./batchPhotoTags";
import { photoCriteria, photoPageQuery, libraryFacetsQuery, libraryFields, orientationLabels, type Orientation, type PhotoCursor } from "./photoPageQuery";
import { photoReferenceSourcesQuery, referenceSourceLabel, type PhotoReferenceSource } from "./photoReferenceSources";
import { usePhotoPages, useSearchTerm, type PhotoPage } from "./usePhotoPages";

type PhotoCard = PhotoCursor & ReviewPhoto & {
  importBatch?: string;
  aiEnabled?: boolean;
  aiLocks?: { tags?: boolean; altText?: boolean };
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
  focalLengths?: string[];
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
function MultiSelect({ label, values, options, onToggle }: {
  label: string; values: string[]; options: readonly { title: string; value: string }[]; onToggle: (value: string) => void;
}) {
  return <fieldset>
    <legend>{label}</legend>
    <div className="ql-row">
      {options.map(option => <button key={option.value} type="button" onClick={() => onToggle(option.value)}
        aria-pressed={values.includes(option.value)}>{option.title}</button>)}
    </div>
  </fieldset>;
}
const extraKeys = ["ai", "batch", "pick", "missing", "stars", "visibility", "fromDate", "toDate", "minFocal", "maxFocal", "color"] as const;
function options(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);
}

export function PhotoLibraryDashboard() {
  const client = useClient({ apiVersion: "2025-02-19" });
  const { navigate } = useRouter();
  const { groupIndex, routerPanesState, params, setParams } = usePaneRouter();

  const user = useCurrentUser();
  const { projectId, dataset } = client.config();
  const history = useLibraryHistory([projectId, dataset, user?.id].join("."));
  const [compareRows, setCompareRows] = useState<ReviewPhoto[]>();
  const [similar, setSimilar] = useState(false);
  const [preflight, setPreflight] = useState<{ hide: boolean; rows: VisibilityRow[] }>();
  const [palette, setPalette] = useState<string[]>([]);
  const [paletteLoading, setPaletteLoading] = useState(false);
  const [albumName, setAlbumName] = useState("");
  const [expanded, setExpanded] = useState(false);
  const extraParams = JSON.stringify(Object.fromEntries(extraKeys.flatMap(key => params?.[key] ? [[key, params[key]]] : [])));
  const filters = useMemo<LibraryFilters>(() => JSON.parse(extraParams), [extraParams]);
  const updateFilter = (key: keyof LibraryFilters, value: string) => setParams({ ...params, [key]: value || undefined });
  const [focusId, setFocusId] = useState("");
  const grid = useRef<HTMLElement>(null);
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
  const hasColor = !!filters.color;
  const focalLengths = filters.minFocal || filters.maxFocal ? facets?.focalLengths : undefined;
  useEffect(() => {
    if (!hasColor) { setPaletteLoading(false); return; }
    const controller = new AbortController();
    setPaletteLoading(true);
    client.fetch<string[]>(libraryPaletteQuery, {}, { signal: controller.signal })
      .then(colors => { if (!controller.signal.aborted) setPalette(colors); })
      .catch(() => { if (!controller.signal.aborted) setError("无法读取主色。请刷新后重试。"); })
      .finally(() => { if (!controller.signal.aborted) setPaletteLoading(false); });
    return () => controller.abort();
  }, [client, hasColor, facetVersion]);
  const criteria = useMemo(() => photoCriteria({
    ...filters, focalLengths, palette: filters.color ? palette.filter(color => colorFamily(color) === filters.color) : undefined,
    search: term, album: albumFilter, places: placesFilter, subjects: subjectsFilter, conditions: conditionsFilter,
    orientation: orientationFilter === "all" ? undefined : orientationFilter,
  }, sortMode === "createdAt" ? "imported" : sortMode === "date" ? "captured" : "sortOrder"),
  [term, albumFilter, placesFilter, subjectsFilter, conditionsFilter, orientationFilter, sortMode, filters, palette, focalLengths]);

  const fetchPage = useCallback((cursor: PhotoCursor | undefined, signal: AbortSignal) => {
    const { query, params } = photoPageQuery(criteria, libraryFields, cursor);
    return client.fetch<PhotoPage<PhotoCard>>(query, params, { signal });
  }, [client, criteria]);
  const page = usePhotoPages(fetchPage);
  const filteredPhotos = page.rows;
  const isLoading = page.loading || waitingForSearch || paletteLoading;
  // Selection belongs to the filter the editor sees, including text that has
  // been entered while the next server search is still being debounced.
  const selectionScope = useMemo(() => ({ criteria, search }), [criteria, search]);
  const view = useRef({ criteria, selectionScope, rows: page.rows, next: page.next });
  view.current = { criteria, selectionScope, rows: page.rows, next: page.next };

  useEffect(() => () => deleteCheck.current?.abort(), [selectionScope]);

  useEffect(() => {
    setSelection(new Map());
    lastSelectedIdRef.current = undefined;
    setFocusId("");
    setSimilar(false);
    setCompareRows(undefined);
    setPreflight(undefined);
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

  const selectPhoto = (id: string, event: { shiftKey: boolean }) => {
    deleteCheck.current?.abort();
    const index = filteredPhotos.findIndex((photo) => photo._id === id);
    setFocusId(id);
    if (event.shiftKey) {
      const range = selectionRange(filteredPhotos, lastSelectedIdRef.current, id);
      setSelection(current => {
        const next = new Map(current);
        for (const photo of range) next.set(photo._id, photo);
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
    if (!window.confirm("将选中全部 " + page.total + " 张匹配照片，包括尚未加载的 " +
      (page.total - filteredPhotos.length) + " 张。继续吗？")) return;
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

  const review = async (hide: boolean) => {
    if (!selection.size) return;
    deleteCheck.current?.abort();
    const active = new AbortController();
    deleteCheck.current = active;
    setIsUpdatingVisibility(true); setError(undefined); setMessage(undefined);
    try {
      const rows = await reviewVisibility(client, [...selection.keys()], active.signal);
      if (!active.signal.aborted && view.current.selectionScope === selectionScope) setPreflight({ hide, rows });
    } catch (reason) {
      if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : "读取引用失败，未修改照片。");
    } finally { setIsUpdatingVisibility(false); }
  };

  const write = async (ids: string[], edit: PhotoEdits, reviewed?: VisibilityRow[], undo?: LibraryEntry) => {
    if (!ids.length) return;
    setPreflight(undefined); setIsUpdatingVisibility(true); setError(undefined); setMessage(undefined);
    const label = undo ? "撤销「" + undo.label + "」" :
      "rating" in edit ? (edit.rating ? "设为 " + edit.rating + " 星" : "清除星级") :
      "pickStatus" in edit ? (edit.pickStatus ? pickLabels[edit.pickStatus as keyof typeof pickLabels] : "清除标记") :
      "album" in edit ? (edit.album ? "加入相册" : "移出相册") : edit.isHidden ? "隐藏" : "公开";
    try {
      const result = await changePhotos(client, ids, undo?.changes ?? edit, reviewed);
      const changed = result.changes.map(change => change.id);
      const retry = [...result.failed, ...result.conflicts];
      if (undo) history.record(label, [], changed.length, { entry: undo, restored: changed });
      else history.record(label, result.changes);
      if (view.current.selectionScope === selectionScope) {
        setCompareRows(old => old?.map(row => {
          const change = result.changes.find(item => item.id === row._id);
          return change ? { ...row, ...change.after } as ReviewPhoto : row;
        }));
        if (!undo && (reviewed || "album" in edit || retry.length)) {
          setSelection(new Map(retry.filter(id => selection.has(id)).map(id => [id, selection.get(id)!])));
        } else if (!undo) {
          const remain = await client.fetch<string[]>(`*[_id in $ids && ${criteria.where}]._id`,
            { ...criteria.params, ids }, { useCdn: false }).catch(() => ids);
          if (view.current.selectionScope === selectionScope) {
            setSelection(current => new Map([...current].filter(([id]) => !ids.includes(id) || remain.includes(id))));
          }
        }
      }
      setMessage(label + " · 已更改 " + changed.length + " 张，未变化 " + result.unchanged + " 张。");
      if (undo) loadPhotos();
      else await refreshChanged(ids, "album" in edit);
      if (retry.length) setError(result.conflicts.length + " 张照片或引用已变化，已跳过。" + result.failed.length + " 张保存失败，请刷新核对后重试。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "更新失败，请刷新后重试。");
    } finally { setIsUpdatingVisibility(false); }
  };

  const addClassification = async () => {
    if (!selectedPhotos.length || (!batchSubjects.length && !batchConditions.length)) { setError("请先选择要添加的主体标签或时间 / 天气标签。"); return; }
    setIsUpdatingClassification(true); setError(undefined); setMessage(undefined);
    try {
      const ids = [...selection.keys()];
      const log: LibraryChange[] = [];
      const result = await addPhotoTags(client, ids, { subjects: batchSubjects, conditions: batchConditions }, log);
      history.record("添加标签", log);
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
      const latest = await client.fetch<PhotoCard[]>('*[_type == "photo" && _id in $ids && aiClassification.status == "suggested" && aiEnabled != false]{_id, _rev, subjects, conditions, altText, aiClassification, aiLocks}', { ids }, { perspective: "raw" });
      const tx = client.transaction();
      for (const photo of latest) {
        const ai = photo.aiClassification!;
        const subjects = (ai.subjects ?? []).map(item => item.value).filter((v): v is string => !!v && subjectValues.has(v));
        const conditions = (ai.conditions ?? []).map(item => item.value).filter((v): v is string => !!v && conditionValues.has(v));
        tx.patch(photo._id, patch => patch.ifRevisionId(photo._rev).set({
          ...(!photo.aiLocks?.tags ? {
          subjects: Array.from(new Set([...(photo.subjects ?? []), ...subjects])).slice(0, 5),
          conditions: Array.from(new Set([...(photo.conditions ?? []), ...conditions])).slice(0, 4),
          ...(ai.primarySubject && subjectValues.has(ai.primarySubject) ? { primarySubject: ai.primarySubject } : {}),
          } : {}),
          ...(!photo.aiLocks?.altText && !photo.altText && ai.altText ? { altText: ai.altText.slice(0, 160) } : {}),
          "aiClassification.status": "approved",
        }));
      }
      if (latest.length) await tx.commit();
      history.record("应用 AI 建议", [], latest.length);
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
      history.record("删除照片", [], ids.length);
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

  const retryAi = async (photo: PhotoCard) => {
    if (photo.aiClassification?.status !== "error" || photo.aiEnabled === false) return;
    setError(undefined); setMessage(undefined); setIsApplyingAi(true);
    try {
      await client.patch(photo._id).ifRevisionId(photo._rev).set({ "aiClassification.status": "queued" }).unset(["aiClassification.error"]).commit();
      history.record("重新提交 AI 任务", [], 1);
      setMessage("已重新提交 AI 任务。");
      setSelection(new Map());
      await refreshChanged([photo._id]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "重新提交 AI 处理失败，请稍后重试。");
    } finally { setIsApplyingAi(false); }
  };

  function applySmartAlbum(album?: SmartAlbum) {
    setParams({ ...params, ...Object.fromEntries(extraKeys.map(key => [key, album?.filters[key] || undefined])),
      album: album?.album || undefined });
    setSearch(album?.search || ""); setPlacesFilter(album?.places ?? []);
    setSubjectsFilter(album?.subjects ?? []); setConditionsFilter(album?.conditions ?? []);
    setOrientationFilter(album?.orientation ?? "all"); setSortMode(album?.sort ?? "createdAt");
  }
  const saveAlbum = () => {
    const name = albumName.trim();
    if (!name || (history.albums.some(row => row.name === name) && !window.confirm("更新已收藏的「" + name + "」筛选条件吗？"))) return;
    const item: SmartAlbum = { name, search, filters, subjects: subjectsFilter, conditions: conditionsFilter, places: placesFilter,
      orientation: orientationFilter, album: albumFilter, sort: sortMode };
    history.saveAlbums([item, ...history.albums.filter(row => row.name !== name)]);
    setAlbumName("");
  };
  function choose(ids: string[], compare: boolean) {
    const byId = new Map(filteredPhotos.map(row => [row._id, row]));
    const rows = ids.flatMap(id => byId.has(id) ? [byId.get(id)!] : []);
    setSelection(new Map(rows.map(row => [row._id, row])));
    lastSelectedIdRef.current = rows.at(-1)?._id;
    setSimilar(false);
    if (compare) setCompareRows(rows);
  }
  async function compareSelected() {
    if (selection.size < 2 || selection.size > 4) return;
    const ids = [...selection.keys()];
    setSelecting(true);
    try {
      const rows = await client.fetch<ReviewPhoto[]>(`*[_type == "photo" && _id in $ids]{_id, ${libraryFields}}`,
        { ids }, { useCdn: false });
      if (view.current.selectionScope !== selectionScope) return;
      if (rows.length !== ids.length) { setError("照片已变化，请刷新后重试。"); return; }
      setCompareRows(ids.map(id => rows.find(row => row._id === id)!));
    } catch {
      setError("无法加载比较照片，请重试。");
    } finally { setSelecting(false); }
  }

  const busy = waitingForSearch || selecting || isDeleting || isUpdatingVisibility || isUpdatingClassification || isApplyingAi || isUpdatingAlbum;
  const selectedIds = [...selection.keys()];
  const allLoaded = !!filteredPhotos.length && filteredPhotos.every(row => selection.has(row._id));
  function navigateGrid(event: React.KeyboardEvent<HTMLElement>) {
    if (event.metaKey || event.altKey || event.ctrlKey || busy || !(event.target instanceof HTMLElement)) return;
    const current = event.target.closest<HTMLElement>("[data-image]");
    if (!current) return;
    const index = filteredPhotos.findIndex(row => row._id === current.dataset.image);
    if (index < 0) return;
    const id = filteredPhotos[index]._id;
    const columns = event.key.startsWith("Arrow") ?
      window.getComputedStyle(grid.current!).gridTemplateColumns.split(" ").length : 1;
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[event.key];
    if (step) {
      event.preventDefault();
      const next = filteredPhotos[index + step];
      if (!next) return;
      if (event.shiftKey) {
        lastSelectedIdRef.current ??= id;
        const range = selectionRange(filteredPhotos, lastSelectedIdRef.current, next._id);
        setSelection(old => new Map([...old, ...range.map(row => [row._id, row] as const)]));
      }
      setFocusId(next._id);
      grid.current?.querySelectorAll<HTMLElement>("[data-image]")[index + step]?.focus();
      return;
    }
    const action = pickShortcut(event.key);
    if (action && !event.repeat) {
      event.preventDefault();
      void write(selection.has(id) ? selectedIds : [id], action);
    } else if (event.key === " ") {
      event.preventDefault();
      if (!event.repeat) selectPhoto(id, event);
    } else if (event.key === "Escape") choose([], false);
    else if (event.key.toLowerCase() === "c") void compareSelected();
  }
  const activeFilters = [
    filters.batch && (filters.batch === "latest" ? "最近一次导入" : "导入批次 " + filters.batch.slice(0, 8)),
    filters.ai && "AI " + aiLabels[filters.ai as keyof typeof aiLabels],
    filters.pick && (pickLabels[filters.pick as keyof typeof pickLabels] ?? "未标记"),
    filters.visibility && (filters.visibility === "public" ? "未隐藏" : "已隐藏"),
    filters.missing && "缺少" + missingLabels[filters.missing as keyof typeof missingLabels],
    filters.stars && (filters.stars === "0" ? "未评级" : filters.stars + " 星及以上"),
    filters.color && "主色 · " + colorLabels[filters.color as keyof typeof colorLabels],
    filters.fromDate && "自 " + filters.fromDate, filters.toDate && "至 " + filters.toDate,
    filters.minFocal && "≥ " + filters.minFocal + " mm", filters.maxFocal && "≤ " + filters.maxFocal + " mm",
    orientationFilter !== "all" && orientationLabels[orientationFilter],
    ...placesFilter, ...subjectsFilter.map(key => photoSubjectLabel[key]), ...conditionsFilter.map(key => photoConditionLabel[key]),
  ].filter(Boolean);
  const hasFilters = !!(activeFilters.length || search || albumFilter);
  const undo = (entry: LibraryEntry) => {
    if (!window.confirm("撤销「" + entry.label + "」涉及的 " + entry.changes.length + " 张照片？之后有改动的字段会跳过。")) return;
    void write(entry.changes.map(item => item.id), {}, undefined, entry);
  };
  const latestAction = history.entries[0];
  return <main className="ql-library">
    <header className="ql-row ql-heading">
      <div><h1>全部照片</h1><small>{facets?.total ?? "…"} 张照片 · {albums.length} 个相册</small></div>
      <button type="button" disabled={busy || filteredPhotos.length < 2} onClick={() => setSimilar(true)}>查找相似</button>
      <button type="button" onClick={loadPhotos} disabled={isLoading || busy}>刷新</button>
    </header>
    <section className="ql-row ql-search" aria-label="照片筛选">
      <input type="search" aria-label="搜索标题、文件名或具体拍摄点" value={search}
        onChange={e => setSearch(e.target.value)} placeholder="搜索标题、文件名、地点、标签或比例" />
      <select value={albumFilter} aria-label="相册" onChange={e => setAlbumFilter(e.target.value)}>
        <option value="">全部相册</option><option value="unassigned">未分配相册（{facets?.unassigned ?? "…"}）</option>
        {albums.map(row => <option key={row._id} value={row._id}>{row.title}（{row.count}）</option>)}
      </select>
      <select aria-label="排序" value={sortMode} onChange={event => setSortMode(event.target.value as typeof sortMode)}>
        <option value="createdAt">最近导入</option><option value="date">拍摄日期</option><option value="sortOrder">排序值</option>
      </select>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>筛选与收藏{activeFilters.length ? " · " + activeFilters.length : ""}</button>
      {hasFilters && <button type="button" onClick={() => applySmartAlbum()}>重置</button>}
    </section>
    {!!activeFilters.length && <p className="ql-summary">{activeFilters.join(" · ")}</p>}
    <div className="ql-row ql-favorites">
      <button type="button" aria-pressed={filters.batch === "latest"} onClick={() => updateFilter("batch", filters.batch === "latest" ? "" : "latest")}>最近一批</button>
      <button type="button" aria-pressed={filters.ai === "error"} onClick={() => updateFilter("ai", filters.ai === "error" ? "" : "error")}>AI 失败</button>
      <button type="button" aria-pressed={filters.pick === "pick"} onClick={() => updateFilter("pick", filters.pick === "pick" ? "" : "pick")}>精选</button>
      {history.albums.map(item => <div className="ql-group" key={item.name}>
        <button type="button" onClick={() => applySmartAlbum(item)}>☆ {item.name}</button>
        <button type="button" aria-label={"取消收藏 " + item.name}
          onClick={() => history.saveAlbums(history.albums.filter(row => row.name !== item.name))}>×</button>
      </div>)}
    </div>
    {expanded && <section className="ql-filters">
      <div className="ql-fields">
        <label>选片标记<select value={filters.pick || ""} onChange={e => updateFilter("pick", e.target.value)}>
          <option value="">全部</option>{options(pickLabels)}<option value="none">未标记</option></select></label>
        <label>星级<select value={filters.stars || ""} onChange={e => updateFilter("stars", e.target.value)}>
          <option value="">全部</option><option value="0">未评级</option>{[1, 2, 3, 4, 5].map(n =>
            <option key={n} value={n}>{n} 星{n < 5 && "及以上"}</option>)}</select></label>
        <label>公开状态<select value={filters.visibility || ""} onChange={e => updateFilter("visibility", e.target.value)}>
          <option value="">全部</option><option value="public">未隐藏</option><option value="hidden">已隐藏</option></select></label>
        <label>AI 状态<select value={filters.ai || ""} onChange={e => updateFilter("ai", e.target.value)}>
          <option value="">全部</option>{options(aiLabels)}</select></label>
        <label>缺少信息<select value={filters.missing || ""} onChange={e => updateFilter("missing", e.target.value)}>
          <option value="">不限</option>{options(missingLabels)}</select></label>
        <label>导入批次<select value={filters.batch || ""} onChange={e => updateFilter("batch", e.target.value)}>
          <option value="">全部</option><option value="latest">最近一批</option>
          {filters.batch && filters.batch !== "latest" && <option value={filters.batch}>本次导入</option>}</select></label>
        <label>主色<select value={filters.color || ""} onChange={e => updateFilter("color", e.target.value)}>
          <option value="">不限</option>{options(colorLabels)}</select></label>
        <label>构图方向<select value={orientationFilter} onChange={e => setOrientationFilter(e.target.value as Orientation | "all")}>
          <option value="all">全部</option>{options(orientationLabels)}</select></label>
        <label>拍摄日期从<input type="date" value={filters.fromDate || ""} onChange={e => updateFilter("fromDate", e.target.value)} /></label>
        <label>拍摄日期至<input type="date" value={filters.toDate || ""} onChange={e => updateFilter("toDate", e.target.value)} /></label>
        <label>最短焦距（mm）<input type="number" min="0" step="any" value={filters.minFocal || ""} onChange={e => updateFilter("minFocal", e.target.value)} /></label>
        <label>最长焦距（mm）<input type="number" min="0" step="any" value={filters.maxFocal || ""} onChange={e => updateFilter("maxFocal", e.target.value)} /></label>
      </div>
      <MultiSelect label="主体" values={subjectsFilter} options={photoSubjectOptions} onToggle={value => toggleValue(setSubjectsFilter, value)} />
      <MultiSelect label="时间 / 天气" values={conditionsFilter} options={photoConditionOptions} onToggle={value => toggleValue(setConditionsFilter, value)} />
      <MultiSelect label="地点" values={placesFilter} options={placeOptions} onToggle={value => toggleValue(setPlacesFilter, value)} />
      <div className="ql-row">
        <input placeholder="智能相册名称" aria-label="智能相册名称" maxLength={48} value={albumName} onChange={e => setAlbumName(e.target.value)} />
        <button type="button" disabled={!albumName.trim() || !hasFilters} onClick={saveAlbum}>收藏当前筛选</button>
      </div>
      <small>智能相册保存在本机，打开时按当前图库重新筛选。主色仅匹配 Sanity 已提取调色板的照片。</small>
    </section>}
    <details className="ql-log">
      <summary>操作记录 · 当前标签页最近 {history.entries.length} 次</summary>
      <small>可撤销星级、选片标记、相册归属、添加标签和公开状态。删除和 AI 任务不可撤销。</small>
      {history.entries.map((entry, index) => <div className="ql-row" key={entry.timestamp + "-" + index}>
        <small>{new Date(entry.timestamp).toLocaleString("zh-CN")}</small>
        <span>{entry.label} · {entry.count} 张</span>
        {!!entry.changes.length && <button type="button" disabled={busy} onClick={() => undo(entry)}>撤销 {entry.changes.length} 张</button>}
      </div>)}
    </details>
    {history.storageWarning && <p role="alert">{history.storageWarning}</p>}
    <div className="ql-actions">
      <div className="ql-row">
        <label className="ql-select"><input type="checkbox" disabled={busy || !filteredPhotos.length}
          checked={allLoaded} onChange={() => choose(allLoaded ? [] : filteredPhotos.map(photo => photo._id), false)} />
          已加载 {filteredPhotos.length} 张</label>
        <button type="button" disabled={busy || !page.total} onClick={() => void toggleAll()}>
          {allSelected ? "取消全选" : "全选匹配 " + page.total + " 张"}</button>
        <strong>已选 {selection.size} 张</strong>
        {!!selection.size && <>
          <button type="button" disabled={busy} onClick={() => choose([], false)}>清空选择</button>
          <button type="button" disabled={busy || selection.size < 2 || selection.size > 4}
            onClick={() => void compareSelected()}>比较 2–4 张</button>
          <button type="button" className="ql-primary" disabled={busy || selection.size < 2 || selection.size > 24}
            title="选择 2–24 张照片进入创作" onClick={() => {
            writeLibrarySelection(selectedIds);
            navigate({ panes: [[{ id: "workbench", params: { tab: "create" } }]] });
          }}>多图创作</button>
        </>}
      </div>
      {selection.size > 0 && <>
        <div className="ql-row">
          <PickBar disabled={busy} onChange={pickStatus => void write(selectedIds, { pickStatus })} />
          <RatingBar disabled={busy} onChange={rating => void write(selectedIds, { rating })} />
          <button type="button" disabled={busy} onClick={() => void review(false)}>批量公开</button>
          <button type="button" disabled={busy} onClick={() => void review(true)}>批量隐藏</button>
          {selectedPhotos.some(photo => photo.aiClassification?.status === "suggested") &&
            <button type="button" disabled={busy} onClick={() => void applyAiSuggestions()}>应用已有 AI 建议</button>}
          <button type="button" className="ql-danger" disabled={busy} onClick={() => void deleteSelected()}>
            {isDeleting ? "正在删除…" : "删除已选 (" + selection.size + ")"}</button>
        </div>
        {selection.size > filteredPhotos.length && <small>包含 {selection.size - filteredPhotos.length} 张尚未加载的照片。</small>}
      </>}
      {error && <p role="alert">{error}</p>}
      {message && <div className="ql-row" role="status"><span>{message}</span>
        {!!latestAction?.changes.length && <button type="button" disabled={busy} onClick={() => undo(latestAction)}>撤销「{latestAction.label}」</button>}
      </div>}
    </div>
    {selection.size > 0 && <details className="ql-log">
      <summary>批量管理相册和标签</summary>
      <div className="ql-row">
        <select value={albumToAssign} aria-label="目标相册" disabled={busy} onChange={e => setAlbumToAssign(e.target.value)}>
          <option value="">移出相册</option>{albums.map(album => <option key={album._id} value={album._id}>{album.title}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={() => void write(selectedIds, {
          album: albumToAssign ? { _type: "reference", _ref: albumToAssign } : null,
        })}>{albumToAssign ? "加入相册" : "移出相册"}</button>
        <button type="button" disabled={busy} onClick={() => void createAlbum()}>新建相册</button>
      </div>
      <MultiSelect label="主体" values={batchSubjects} options={photoSubjectOptions} onToggle={value => toggleValue(setBatchSubjects, value)} />
      <MultiSelect label="时间 / 天气" values={batchConditions} options={photoConditionOptions} onToggle={value => toggleValue(setBatchConditions, value)} />
      <button type="button" disabled={busy || (!batchSubjects.length && !batchConditions.length)}
        onClick={() => void addClassification()}>{isUpdatingClassification ? "正在保存…" : "追加标签到已选照片"}</button>
    </details>}
    <small className="ql-hint">点击缩略图选片，Shift 连选。方向键移动，空格选择，C 比较，0–5 评级，P 精选、U 待定、X 淘汰。标记不会隐藏照片。</small>
    {isLoading && <p role="status">正在读取照片…</p>}
    {!isLoading && !page.error && !page.total && <p>{facets?.total === 0 ? "还没有照片。" : "没有符合筛选条件的照片。"}</p>}
    <section ref={grid} className="ql-grid" onKeyDown={navigateGrid} aria-label="照片列表">
      {filteredPhotos.map(photo => {
        const selected = selection.has(photo._id);
        const title = photo.title || photo.sourceFilename || "未命名照片";
        const labels = [photo.album?.title || "未分配相册", photo.place?.title, photo.spot,
          photo.subjects?.map(subject => photoSubjectLabel[subject] ?? subject).join("、"),
          photo.conditions?.map(condition => photoConditionLabel[condition] ?? condition).join("、"),
          photo.date || formatDate(photo.createdAt), photo.focalLength].filter(Boolean).join(" · ");
        const ai = photo.aiClassification?.status;
        return <article key={photo._id} data-selected={selected} data-focused={focusId === photo._id}>
          <button type="button" className="ql-thumbnail" data-image={photo._id} aria-label={"选中" + title}
            aria-pressed={selected} onFocus={() => setFocusId(photo._id)}
            onClick={event => { if (!busy) selectPhoto(photo._id, event); }}>
            {photo.imageUrl ? <img loading="lazy" decoding="async" src={photo.imageUrl + "?w=640&q=80&auto=format"}
              onError={event => { event.currentTarget.hidden = true; }} alt={photo.altText || ""} /> : "无图片"}
            {photo.pickStatus && <b>{pickLabels[photo.pickStatus]}</b>}
          </button>
          <div className="ql-caption">
            <label className="ql-select">
              <input type="checkbox" checked={selected} disabled={busy}
                onClick={event => selectPhoto(photo._id, event)} onChange={() => undefined} />
              <strong title={title}>{title}</strong>
            </label>
            <small title={labels}>{labels}</small>
            <RatingBar rating={photo.rating} disabled={busy} onChange={rating => void write([photo._id], { rating })} />
            <div className="ql-row">
              <small>{photo.isHidden ? "已隐藏" : "未隐藏"}{ai && ai !== "approved" ? " · AI " + aiLabels[ai] : ""}</small>
              {ai === "error" && photo.aiEnabled !== false && <button type="button" disabled={busy} onClick={() => void retryAi(photo)}>重试 AI</button>}
              <button type="button" aria-label={"编辑" + title} onClick={() => openPhoto(photo._id)}>编辑</button>
              <button type="button" className="ql-danger" disabled={busy} onClick={() => void deleteOne(photo)}>删除</button>
            </div>
          </div>
        </article>;
      })}
    </section>
    {facetError && <p role="alert">筛选选项读取失败。<button type="button" onClick={() => setFacetVersion(v => v + 1)}>重试筛选选项</button></p>}
    {page.error && <p role="alert">{page.error} <button type="button" onClick={page.retry}>重试读取照片</button></p>}
    {page.more && <button className="ql-more" type="button" disabled={busy || isLoading} onClick={page.next}>加载更多照片</button>}
    {preflight && <VisibilityReview rows={preflight.rows} hide={preflight.hide} onClose={() => setPreflight(undefined)}
      onConfirm={rows => void write(rows.map(row => row._id), { isHidden: preflight.hide }, rows)} />}
    {compareRows && <ComparePhotos rows={compareRows} busy={busy} feedback={error || message}
      edit={(ids, values) => void write(ids, values)} onClose={() => setCompareRows(undefined)} />}
    {similar && <SimilarPhotos rows={filteredPhotos} onClose={() => setSimilar(false)} onChoose={choose} />}
  </main>;
}
