import { useEffect, useState } from "react";
import { getPublishedId, useClient, useFormValue } from "sanity";
import { useRouter } from "sanity/router";
import { cmsPlacementQueryFields, cmsSinglePhotoUsageQuery, type CmsPlacementSnapshot } from "../../src/lib/cmsQueries";
import { resolveCmsPlacements } from "../../src/lib/pageContentAdapter";
import { storyIsPlaced } from "../../src/lib/storyVisibility";
import { contentPages, isContentPageKey } from "../../src/lib/pageContentPages";
import { photoReferenceSourcesQuery, referenceSourceLabel, type PhotoReferenceSource } from "./photoReferenceSources";

type Usage = CmsPlacementSnapshot & {
  stories: { title: string; coverId: string; independent?: boolean; ready: boolean }[];
};

export function PhotoUsageInput() {
  const value = useFormValue(["_id"]);
  return <PhotoUsageDetails documentId={typeof value === "string" ? value : ""} />;
}

export function PhotoUsageDetails({ documentId }: { documentId: string }) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const router = useRouter();
  const id = getPublishedId(documentId);
  const [result, setResult] = useState<{ id: string; usage?: Usage; sources?: PhotoReferenceSource[] }>();

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([
      client.fetch<Usage>(cmsSinglePhotoUsageQuery, { id }, { ...options, perspective: "published" }),
      client.fetch<PhotoReferenceSource[]>(photoReferenceSourcesQuery, { ids: [id] }, { ...options, perspective: "raw", useCdn: false }),
    ])
      .then(([usage, sources]) => { if (!controller.signal.aborted) setResult({ id, usage, sources }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ id }); });
    return () => controller.abort();
  }, [client, id]);

  if (!id) return <p>保存照片后可查看引用。</p>;
  if (result?.id !== id) return <p role="status">正在查询照片使用情况…</p>;
  if (!result.usage) return <p role="status">暂时无法读取照片使用情况。</p>;

  const usage = result.usage;
  const placements = resolveCmsPlacements(usage);
  const pages = [...(placements.get(id) ?? [])].map((key) => contentPages[key].label);
  const covers = new Set(usage.photos.filter(photo => photo.src && photo.filename && photo.title).map(photo => photo.id));
  const visibleStories = usage.stories.filter(({ title, coverId, independent, ready }) =>
    title && ready && covers.has(coverId) && storyIsPlaced(coverId, independent, placements)).map(({ title }) => title);
  const sources = new Map(result.sources?.map(source => [getPublishedId(source._id), source]));
  return (
    <div>
      <p><strong>页面内容</strong> · {pages.length ? pages.join("、") : "未用于已发布的页面模块"}</p>
      {visibleStories.length > 0 && <p><strong>已公开手记</strong> · {visibleStories.join("、")}</p>}
      {usage.stories.length > visibleStories.length && <p>另有 {usage.stories.length - visibleStories.length} 篇未公开手记引用此照片。</p>}
      <p><strong>引用来源</strong>{!sources.size && " · 没有文档引用"}</p>
      {sources.size > 0 && (
        <ul>
          {[...sources].map(([id, source]) => (
            <li key={id}><button type="button" onClick={() => router.navigateIntent("edit", { id, type: source._type })}>{referenceSourceLabel(source)}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PagePhotoUsage({ options }: { options?: Record<string, unknown> }) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<CmsPlacementSnapshot | null>();
  const pageKey = options?.pageKey;

  useEffect(() => {
    const controller = new AbortController();
    client.fetch<CmsPlacementSnapshot>(`{${cmsPlacementQueryFields}}`, {}, { perspective: "published", signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setSnapshot(data); })
      .catch(() => { if (!controller.signal.aborted) setSnapshot(null); });
    return () => controller.abort();
  }, [client]);

  if (!isContentPageKey(pageKey)) return null;
  if (snapshot === undefined) return <p role="status" style={{ padding: 16 }}>正在读取页面照片…</p>;
  if (snapshot === null) return <p role="status" style={{ padding: 16 }}>读取失败，请重新打开此面板。</p>;
  const placements = resolveCmsPlacements(snapshot);
  const items = snapshot.photos.filter(({ id }) => placements.get(id)?.has(pageKey));
  return (
    <section aria-label={contentPages[pageKey].label} style={{ padding: 16 }}>
      <p>{items.length ? `${items.length} 张照片用于已发布的页面模块` : "此页还没有通过内容模块选入照片。"}</p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 12 }}>
        {items.map(({ id, src, title }) => (
          <button key={id} type="button" onClick={() => router.navigateIntent("edit", { id, type: "photo" })} style={{ padding: 6, cursor: "pointer" }}>
            {src && <img src={`${src}?w=300&h=180&fit=max&auto=format`} alt="" loading="lazy" style={{ width: "100%", height: 100, objectFit: "contain" }} />}
            <span>{title}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
