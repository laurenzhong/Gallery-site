import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  getPublishedId,
  insert,
  PatchEvent,
  set,
  setIfMissing,
  unset,
  useClient,
  useFormValue,
  usePerspective,
  type ArrayInputFunctionsProps,
  type ArrayOfObjectsInputProps,
  type Path,
  type ReferenceInputProps,
} from "sanity";
import { photoCriteria, photoPageQuery, pickerFields, pickerOptionsQuery, orientationLabels, type Orientation, type PhotoCursor, type PhotoOrder } from "./photoPageQuery";
import { usePhotoPages, useSearchTerm, type PhotoPage } from "./usePhotoPages";
import { filenamePhotoPages } from "./filenamePhotoPages";
import { galleryFeatureKeys } from "../../src/lib/galleryFeatureQuery";
import { giftPhotoFilter } from "../schemaTypes/photoGift";
import { PhotoGiftPreview } from "./PhotoGiftPreview";
import {
  featureCaptureDate, featureDateFields, hasClockTime, visiblePhoto, yearbookMonthFilter, type FeatureDate,
} from "../../src/lib/galleryFeatureDefaults";
import "./PhotoReferenceInput.css";

type Photo = PhotoCursor & FeatureDate & {
  _originalId?: string;
  title?: string;
  filename?: string;
  date?: string;
  imageUrl?: string;
  isHidden?: boolean;
  categoryVisible?: boolean;
  published?: boolean;
};

type PickerOrder = Exclude<PhotoOrder, "updated">;
const orderings: Record<PickerOrder, string> = {
  imported: "最近导入", captured: "拍摄日期（最新优先）", sortOrder: "排序值（从小到大）", filename: "文件名",
};
type Option = { _id: string; title: string };
type PhotoPickerProps = {
  onSelect: (photos: Photo[]) => void;
  multiple?: boolean;
  currentIds?: string[];
  pagePhotos?: boolean;
  publishedOnly?: boolean;
  gift?: boolean;
  monthPath?: Path;
  needsTime?: boolean;
};

function PhotoPicker({ onSelect, onDismiss, multiple, currentIds, pagePhotos, publishedOnly, gift, monthPath, needsTime }: PhotoPickerProps & { onDismiss: () => void }) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const { perspectiveStack } = usePerspective();
  const perspective = publishedOnly ? "published" : perspectiveStack;
  const monthValue = useFormValue(monthPath ?? ["_type"]);
  const month = monthPath && typeof monthValue === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue) ? monthValue : undefined;
  const fields = publishedOnly ? `${pickerFields}, ${featureDateFields}` : pickerFields;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [options, setOptions] = useState<{ albums: Option[]; categories: Option[] }>({ albums: [], categories: [] });
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [album, setAlbum] = useState("");
  const [category, setCategory] = useState("");
  const [orientation, setOrientation] = useState<Orientation | "">("");
  const [ordering, setOrdering] = useState<PickerOrder>("imported");
  const term = useSearchTerm(search);
  const criteria = useMemo(() => {
    const result = photoCriteria({ search: term, album, category, orientation: orientation || undefined }, ordering);
    if (publishedOnly) result.where += " && " + (gift ? giftPhotoFilter : visiblePhoto);
    if (month) {
      const { filter, params } = yearbookMonthFilter(month);
      result.where += " && " + filter;
      Object.assign(result.params, params);
    }
    return result;
  }, [term, album, category, orientation, ordering, publishedOnly, gift, month]);
  const [selection, setSelection] = useState<Photo[]>([]);
  const current = new Set(currentIds);
  const pending = selection.filter((photo) => !current.has(photo._id));
  const selectedIds = new Set(pending.map((photo) => photo._id));

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    heading.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setOptionsFailed(false);
    client.fetch<typeof options>(pickerOptionsQuery, {}, { perspective, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setOptions(value); })
      .catch(() => { if (!controller.signal.aborted) setOptionsFailed(true); });
    return () => controller.abort();
  }, [client, perspective, attempt]);

  const readPage = useMemo(() => {
    if (criteria.order === "filename") return filenamePhotoPages<Photo>(client, criteria, fields, perspective);
    return (cursor: PhotoCursor | undefined, signal: AbortSignal) => {
      const { query, params } = photoPageQuery(criteria, fields, cursor);
      return client.fetch<PhotoPage<Photo>>(query, params, { perspective, signal });
    };
  }, [client, criteria, fields, perspective]);
  const fetchPage = useCallback(async (cursor: PhotoCursor | undefined, signal: AbortSignal) => {
    const page = await readPage(cursor, signal);
    const ids = page.rows.filter(photo => photo._originalId && photo._originalId !== photo._id).map(photo => photo._id);
    const published = new Set(ids.length
      ? await client.fetch<string[]>(`*[_type == "photo" && _id in $ids]._id`, { ids }, { perspective: "published", signal })
      : []);
    return { ...page, rows: page.rows.map(photo => ({ ...photo,
      published: !photo._originalId || photo._originalId === photo._id || published.has(photo._id),
    })) };
  }, [client, readPage]);
  const page = usePhotoPages(fetchPage);
  const searching = search !== term;

  const choosePhoto = (photo: Photo) => {
    if (!multiple) {
      onSelect([photo]);
      return;
    }
    setSelection((previous) => previous.some((item) => item._id === photo._id)
      ? previous.filter((item) => item._id !== photo._id)
      : [...previous, photo]);
  };

  return (
    <dialog
      className="photo-reference-dialog"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); dialog.current?.close(); }}
      onClose={onDismiss}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        dialog.current?.close();
      }}
    >
      <div className="photo-reference-dialog__header">
        <h2 id={titleId} ref={heading} tabIndex={-1}>从照片库选图{month && ` · ${month}`}</h2>
        <button className="photo-reference-button" type="button" onClick={() => dialog.current?.close()}>关闭</button>
      </div>
      <div className="photo-reference-dialog__filters" onChange={() => {
        if (scrollArea.current) scrollArea.current.scrollTop = 0;
      }}>
        <label className="photo-reference-dialog__search">
          搜索照片
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="标题、文件名、地点、日期或标签" />
        </label>
        <label>
          相册
          <select value={album} onChange={(event) => setAlbum(event.target.value)}>
            <option value="">全部相册</option>
            {options.albums.map(({ _id, title }) => <option key={_id} value={_id}>{title}</option>)}
          </select>
        </label>
        <label>
          分类
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">全部分类</option>
            {options.categories.map(({ _id, title }) => <option key={_id} value={_id}>{title}</option>)}
          </select>
        </label>
        <label>
          横竖幅
          <select value={orientation} onChange={(event) => setOrientation(event.target.value as Orientation | "")}>
            <option value="">全部比例</option>
            {Object.entries(orientationLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>
          排序
          <select value={ordering} onChange={(event) => setOrdering(event.target.value as PickerOrder)}>
            {Object.entries(orderings).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="photo-reference-dialog__results" ref={scrollArea}>
        <p className="photo-reference-dialog__status" role="status">
          {searching || page.loading ? "正在读取照片…" : page.error ? "读取照片失败。" : !page.total ? "没有符合条件的照片。" : `显示 ${page.rows.length} / ${page.total} 张照片`}
        </p>
        {page.error && <button className="photo-reference-button" type="button" onClick={page.retry}>重试读取照片</button>}
        {optionsFailed && <button className="photo-reference-button" type="button" onClick={() => setAttempt(value => value + 1)}>重新读取筛选选项</button>}
        <div className="photo-reference-dialog__grid">
          {!searching && page.rows.map((photo) => {
            const existing = current.has(photo._id);
            const selected = selectedIds.has(photo._id);
            const title = photo.title || photo.filename || "未命名照片";
            const hidden = photo.isHidden || photo.categoryVisible === false;
            const at = publishedOnly ? featureCaptureDate(photo) : photo.date;
            const dateIssue = month && at?.slice(0, 7) !== month ? "非当月照片" : needsTime && !hasClockTime(at) ? "无拍摄时刻" : "";
            const unavailable = (pagePhotos && (hidden || !photo.imageUrl)) || (publishedOnly && !photo.published) || !!dateIssue;
            const status = hidden ? "已隐藏" : !photo.imageUrl ? "缺少图片" : dateIssue || (existing ? (multiple ? "已添加" : "当前照片") : selected ? "已选" : !photo.published ? "未发布" : "");
            return (
              <button
                className="photo-reference-card"
                key={photo._id}
                type="button"
                disabled={existing || unavailable}
                aria-pressed={multiple ? existing || selected : undefined}
                onClick={() => choosePhoto(photo)}
              >
                <span className="photo-reference-card__image">
                  {photo.imageUrl
                    ? <img src={`${photo.imageUrl}?w=400&h=320&fit=max&q=75&auto=format`} alt="" loading="lazy" />
                    : <span>暂无缩略图</span>}
                  {status && <span className="photo-reference-card__status">{status}</span>}
                </span>
                <span className="photo-reference-card__title" title={title}>{title}</span>
                <span className="photo-reference-card__detail">
                  <span title={photo.filename}>{photo.filename === title ? "" : photo.filename}</span>
                  {at && <time dateTime={at}>{publishedOnly ? at.slice(0, needsTime ? 16 : 10).replace("T", " ") : at}</time>}
                </span>
              </button>
            );
          })}
        </div>
        {!searching && page.more && (
          <button className="photo-reference-button photo-reference-dialog__more" type="button" disabled={page.loading} onClick={page.next}>加载更多</button>
        )}
      </div>
      {multiple && (
        <div className="photo-reference-dialog__footer">
          <span role="status">已选 {pending.length} 张</span>
          <button className="photo-reference-button photo-reference-button--primary" type="button" disabled={!pending.length} onClick={() => onSelect(pending)}>
            添加照片
          </button>
        </div>
      )}
    </dialog>
  );
}

function PhotoPickerButton({ label, onSelect, ...pickerProps }: PhotoPickerProps & { label: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const dismiss = () => {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return (
    <>
      <button className="photo-reference-button photo-reference-button--browse" ref={trigger} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <PhotoPicker {...pickerProps} onDismiss={dismiss} onSelect={(photos) => {
          dismiss();
          onSelect(photos);
        }} />
      )}
    </>
  );
}

function referenceData(photo: Photo, type: string, weak: boolean) {
  return {
    _type: type,
    _ref: getPublishedId(photo._id),
    ...((weak || !photo.published) && { _weak: true }),
    ...(!photo.published && { _strengthenOnPublish: { type: "photo", weak } }),
  };
}

export function PhotoReferenceInput(props: ReferenceInputProps) {
  const current = props.value?._ref;
  const documentType = useFormValue(["_type"]);
  const gift = documentType === "siteSettings" && props.path[0] === "photoGift";
  const publishedOnly = gift || galleryFeatureKeys.some(key => key === documentType);
  const pagePhotos = publishedOnly || documentType === "pageContent" || props.path[0] === "aboutBio";
  return (
    <>
      {!props.readOnly && (
        <PhotoPickerButton
          label={current ? "从照片库更换" : "从照片库选图"}
          currentIds={current ? [getPublishedId(current)] : []}
          pagePhotos={pagePhotos}
          publishedOnly={publishedOnly}
          gift={gift}
          monthPath={documentType === "yearbookSettings" ? [...props.path.slice(0, -1), "month"] : undefined}
          needsTime={documentType === "lightClockSettings" && props.path.at(-1) === "opening"}
          onSelect={([photo]) => {
            const reference = referenceData(photo, props.schemaType.name, Boolean(props.schemaType.weak));
            props.onChange([
              setIfMissing({}),
              set(reference._type, ["_type"]),
              set(reference._ref, ["_ref"]),
              reference._weak ? set(true, ["_weak"]) : unset(["_weak"]),
              reference._strengthenOnPublish
                ? set(reference._strengthenOnPublish, ["_strengthenOnPublish"])
                : unset(["_strengthenOnPublish"]),
            ]);
          }}
        />
      )}
      {props.renderDefault(props)}
      {gift && current && <PhotoGiftPreview key={current} id={current} />}
    </>
  );
}

type PhotoReferenceItem = { _key: string; _ref?: string };

function PhotoArrayFunctions(props: ArrayInputFunctionsProps<PhotoReferenceItem, ArrayOfObjectsInputProps["schemaType"]>) {
  const documentType = useFormValue(["_type"]);
  const publishedOnly = galleryFeatureKeys.some(key => key === documentType);
  const member = props.schemaType.of[0];
  if (props.readOnly || !member || !("to" in member) || props.schemaType.options?.disableActions?.includes("add")) return null;
  const currentIds = (props.value ?? []).flatMap((item) => item._ref ? [getPublishedId(item._ref)] : []);
  return (
    <PhotoPickerButton
      label="从照片库添加"
      multiple
      currentIds={currentIds}
      pagePhotos={publishedOnly || documentType === "pageContent"}
      publishedOnly={publishedOnly}
      needsTime={documentType === "lightClockSettings"}
      onSelect={(photos) => {
        const items = photos.map((photo) => ({
          ...referenceData(photo, member.name, "weak" in member && member.weak === true),
          _key: crypto.randomUUID(),
        }));
        props.onChange(PatchEvent.from([setIfMissing([]), insert(items, "after", [-1])]));
      }}
    />
  );
}

export function PhotoArrayInput(props: ArrayOfObjectsInputProps<PhotoReferenceItem>) {
  return props.renderDefault({ ...props, arrayFunctions: PhotoArrayFunctions });
}
