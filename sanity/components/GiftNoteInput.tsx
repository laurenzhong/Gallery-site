import { Button } from "@sanity/ui";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import {
  set, unset, useClient, useDocumentPairPermissions, useFormValue,
  type ArrayOfObjectsInputProps, type TextInputProps,
} from "sanity";
import { needsGiftNote, type GiftNoteItem } from "../../src/lib/giftNotePolicy";
import { requestGiftNote } from "./giftNoteRequest";

type Item = GiftNoteItem & { _key: string };
type PhotosProps = ArrayOfObjectsInputProps<Item>;
type Job = { source: Item; error?: string };
const empty: Item[] = [];
const Notes = createContext<{
  items: Item[];
  jobs: Map<string, Job>;
  editable: boolean;
  toggle: (key: string, enabled: boolean) => void;
  retry: (item: Item) => void;
} | null>(null);

function matches(item: Item, source: Item) {
  return item.photo?._ref === source.photo?._ref && item.note === source.note &&
    item.noteGenerated === source.noteGenerated && item.notePhotoId === source.notePhotoId;
}

// Keep requests above the item dialog. A reorder keeps the key, while removing
// an item or editing its source invalidates the exact request, even on A → B → A.
export function GiftPhotosInput(props: PhotosProps) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const documentId = useFormValue(["_id"]);
  const [access, checking] = useDocumentPairPermissions({
    id: "siteSettings-main", type: "siteSettings", permission: "update",
  });
  const editable = !props.readOnly && !checking && !!access?.granted &&
    (documentId === "siteSettings-main" || documentId === "drafts.siteSettings-main");
  const { value: items = empty, onChange } = props;
  const requests = useRef(new Map<string, Job>());
  const [jobs, showJobs] = useState(new Map<string, Job>());
  const change = useRef(onChange);

  const start = useCallback((item: Item, refresh: boolean) => {
    const { _key } = item;
    const photoId = item.photo?._ref;
    const current = requests.current;
    if (!editable || !photoId || item.noteAuto === false || (current.has(_key) && !current.get(_key)?.error)) return;
    const job: Job = { source: item };
    current.set(_key, job);
    showJobs(new Map(current));
    queueMicrotask(async () => {
      if (current.get(_key) !== job) return;
      try {
        const note = await requestGiftNote(client, photoId, refresh);
        if (current.get(_key) !== job) return;
        if (note === item.note && item.notePhotoId === photoId) {
          current.delete(_key);
          showJobs(new Map(current));
          return;
        }
        // Keep this job reserved until Sanity reflects the patch in the form.
        change.current([
          set(note, [{ _key }, "note"]),
          set(note, [{ _key }, "noteGenerated"]),
          set(photoId, [{ _key }, "notePhotoId"]),
        ]);
      } catch (error) {
        if (current.get(_key) !== job) return;
        current.set(_key, { source: item, error: error instanceof Error ? error.message : "未能生成短笺。" });
        showJobs(new Map(current));
      }
    });
  }, [client, editable]);

  useLayoutEffect(() => {
    const current = requests.current;
    return () => current.clear();
  }, []);
  useLayoutEffect(() => {
    change.current = onChange;
    const current = requests.current;
    for (const [key, job] of current) {
      const item = items.find(row => row._key === key);
      if (!editable || !item || item.noteAuto === false || !matches(item, job.source)) current.delete(key);
    }
    if (current.size !== jobs.size) showJobs(new Map(current));
    if (!editable) return;
    for (const item of items) {
      const { _key } = item;
      if (!_key || current.has(_key)) continue;
      if (item.note && item.note === item.noteGenerated && item.notePhotoId !== item.photo?._ref) {
        // Do not leave the previous photo's text in the draft if generation fails.
        onChange(["note", "noteGenerated", "notePhotoId"].map(name => unset([{ _key }, name])));
      } else if (needsGiftNote(item)) start(item, false);
    }
  }, [editable, items, onChange, start, jobs.size]);

  function toggle(_key: string, enabled: boolean) {
    if (!editable) return;
    if (!enabled) requests.current.delete(_key);
    onChange(set(enabled, [{ _key }, "noteAuto"]));
  }

  const failed = [...jobs.values()].filter(job => job.error).length;
  const pending = jobs.size - failed;
  return (
    <Notes.Provider value={{ items, jobs, editable, toggle, retry: item => start(item, true) }}>
      {props.renderDefault(props)}
      {jobs.size > 0 && <div role="status" style={{ fontSize: 13, lineHeight: 1.6, marginTop: 8 }}>
        {pending > 0 && <span>正在起草 {pending} 份短笺，请等生成结束后再发布。</span>}
        {failed > 0 && <span>{failed} 份未能生成。打开对应作品，可重试、手写或关闭自动生成。</span>}
      </div>}
    </Notes.Provider>
  );
}

export function GiftNoteInput(props: TextInputProps) {
  const notes = useContext(Notes);
  const path = props.path.at(-2);
  const item = typeof path === "object" && "_key" in path ? notes?.items.find(row => row._key === path._key) : undefined;
  if (!notes || !item || !notes.editable || props.readOnly) return props.renderDefault(props);
  const auto = item.noteAuto !== false;
  const job = notes.jobs.get(item._key);
  const generated = item.note && item.note === item.noteGenerated && item.notePhotoId === item.photo?._ref;
  const handleInput: TextInputProps["elementProps"]["onChange"] = event => {
    // Cancel synchronously, including when the editor deliberately clears the field.
    if (auto) notes.toggle(item._key, false);
    props.elementProps.onChange(event);
  };

  return <div style={{ display: "grid", gap: 8, fontSize: 13, lineHeight: 1.5 }}>
    {props.renderDefault({ ...props, elementProps: { ...props.elementProps, onChange: handleInput } })}
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input type="checkbox" checked={auto} onChange={event => notes.toggle(item._key, event.target.checked)} />
        自动生成短笺
      </label>
      {auto && (job?.error || (!job && generated)) &&
        <Button type="button" mode="ghost" tone="primary" text={job?.error ? "重试" : "换一版"}
          onClick={() => notes.retry(item)} />}
    </div>
    <div role="status">
      {!auto ? "已关闭自动生成。可以手写，也可以留空。"
        : !item.photo?._ref ? "选图后自动起草，手写内容会保留。"
        : job?.error ? job.error + " 可以重试或改为手写。"
        : job ? "正在起草。可以关闭作品窗口，手写会停止自动填入。"
        : generated ? "已填入 AI 草稿，修改后会保留你的文字。"
        : item.note ? "已保留手写短笺。清空后重新开启即可起草。"
        : "等待起草…"}
    </div>
  </div>;
}
