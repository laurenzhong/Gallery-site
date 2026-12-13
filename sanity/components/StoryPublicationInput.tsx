import { useSyncExternalStore } from "react";
import { getPublishedId, useDocumentStore, useFormValue, type BooleanInputProps, type PreviewProps } from "sanity";
import { useRouter } from "sanity/router";
import { storyPublicationIndex, storyPublicationQuery, storyPublicationRow, type PublicationStory, type StoryPublicationSnapshot } from "../../src/lib/storyPublication";

type Store = ReturnType<typeof useDocumentStore>;
type Publication = {
  context: ReturnType<typeof storyPublicationIndex>["context"];
  rows: Map<string, ReturnType<typeof storyPublicationIndex>["rows"][number]>;
};
const publications = new WeakMap<Store, ReturnType<typeof createPublicationStore>>();

// A single published read and listener serve all visible story rows and the editor.
function createPublicationStore(store: Store) {
  const listeners = new Set<() => void>();
  let current: Publication | undefined | null;
  let stop: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => listeners.forEach(listener => listener());
  const update = (snapshot: StoryPublicationSnapshot) => {
    clearTimeout(timer);
    const now = Date.now();
    const { context, rows } = storyPublicationIndex(snapshot, true, now);
    current = { context, rows: new Map(rows.map(row => [row.id, row])) };
    const scheduled = rows.filter(row => row.status === "scheduled").map(row => Date.parse(row.publishedAt!)).filter(Number.isFinite);
    if (scheduled.length) timer = setTimeout(() => update(snapshot), Math.min(2_147_483_647, Math.min(...scheduled) - now + 100));
    notify();
  };
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!stop) {
        const subscription = store.listenQuery({
          fetch: storyPublicationQuery,
          listen: '*[_type in ["story","photo","pageContent","category","homepageLayout","photobalconyLayout","siteSettings"] && !(_id in path("drafts.**"))]',
        }, {}, { apiVersion: "2025-02-19", perspective: "published" }).subscribe({
          next: update,
          error: () => { clearTimeout(timer); current = null; notify(); },
        });
        stop = () => { clearTimeout(timer); subscription.unsubscribe(); };
      }
      return () => {
        listeners.delete(listener);
        if (!listeners.size) { stop?.(); stop = undefined; current = undefined; }
      };
    },
  };
}

function usePublication() {
  const store = useDocumentStore();
  let publication = publications.get(store);
  if (!publication) {
    publication = createPublicationStore(store);
    publications.set(store, publication);
  }
  return useSyncExternalStore(publication.subscribe, publication.getSnapshot, () => undefined);
}

function status(snapshot: Publication | undefined | null, id: string) {
  if (snapshot === undefined) return "正在核对网站状态…";
  if (snapshot === null) return "暂时无法核对网站状态";
  const row = snapshot.rows.get(id);
  if (!row) return "尚未发布";
  return row.position ? `${row.reason} · ${row.isPinned ? "置顶 · " : ""}目录第 ${row.position} 篇` : row.reason;
}

export function StoryPublicationPreview(props: PreviewProps & { storyId?: string }) {
  const snapshot = usePublication();
  if (!props.storyId) return props.renderDefault(props);
  const reason = status(snapshot, getPublishedId(props.storyId));
  return props.renderDefault({ ...props, subtitle: [reason, props.subtitle].filter(Boolean).join(" · ") });
}

export function StoryPublicationInput(props: BooleanInputProps) {
  const snapshot = usePublication();
  const router = useRouter();
  const value = useFormValue([]) as Partial<PublicationStory> & { _id?: string; coverPhoto?: { _ref?: string } };
  const id = getPublishedId(value?._id ?? "");
  const coverId = value?.coverPhoto?._ref;
  const after = snapshot && storyPublicationRow({ ...value, id, coverId, independent: props.value }, snapshot.context);
  const current = snapshot?.rows.get(id);
  return <div style={{ display: "grid", gap: 10 }}>
    {props.renderDefault(props)}
    <div role="status" style={{ padding: 12, border: "1px solid currentColor", borderRadius: 5, fontSize: 13, lineHeight: 1.7 }}>
      <div><strong>当前网站</strong> · {status(snapshot, id)}</div>
      {after && (!current || current.status !== after.status || current.independent !== after.independent) &&
        <div><strong>发布后预计</strong> · {after.visible ? (after.independent ? "独立展示" : "随页面展示") : after.reason}</div>}
      {after?.status === "unplaced" && <div>将封面加入公开页面并发布，或启用独立发布。</div>}
      {after?.status === "unavailableCover" && <div>请检查照片、分类的公开状态和图片资源。</div>}
      {coverId && <button type="button" onClick={() => router.navigateIntent("edit", { id: getPublishedId(coverId), type: "photo" })}>查看封面照片</button>}
    </div>
  </div>;
}
