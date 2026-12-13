import { Box, Card, Flex, Select, Text } from "@sanity/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDocumentStore } from "sanity";
import type { UserViewComponent } from "sanity/structure";
import { featureDraftNavigate, featureDraftContent, featureDraftParam, featureDraftReady, galleryFeatureQuery, type GalleryFeatureKey } from "../../src/lib/galleryFeatureQuery";
import { resolveGalleryFeatures, type GalleryFeatureDocuments } from "../../src/lib/galleryFeatures";
import { isPagePreviewOrigin, pageDraftParameter } from "../../src/lib/pageDraftPreview";

function destinations(key: GalleryFeatureKey, draft: GalleryFeatureDocuments, path: string) {
  const { atlasSettings, exhibitionProgram, yearbookSettings } = resolveGalleryFeatures(draft);
  switch (key) {
    case "exhibitionProgram":
      return [
        ["展览馆", "/exhibitions"], ["首页推荐", "/#exhibitions"],
        ...exhibitionProgram.editions.map(show => [show.name, "/exhibition?set=" + show.id]),
      ];
    case "yearbookSettings":
      return [
        ["摄影年鉴", "/yearbook"],
        ...(/^\/yearbook\?year=\d{4}$/.test(path) ? [[path.slice(-4) + " 年", path]] : []),
        ...[...new Set(yearbookSettings.months.map(row => row.month))].sort().map(month =>
          [month, "/yearbook?year=" + month.slice(0, 4) + "&month=" + month]),
      ];
    case "atlasSettings":
      return [
        ...(/^\/(map|field-notes)\?(map-photo|map-route|mode=routes&map-route|photo)=/.test(path) ? [["当前点位", path]] : []),
        ["照片地图", "/map"], ["路线地图", "/map?mode=routes#map-views"], ["路线跟读", "/field-notes"],
        ...atlasSettings.stations.map((station, index) => [station.localTitle, "/field-notes?stop=" + index]),
        ...atlasSettings.areas.map(area => [area.label, "/field-notes?area=" + area.id]),
      ];
    case "archiveSettings":
      return [["时间线", "/archive"], ["颜色探索", "/archive?view=colour"], ["底片册", "/archive?layout=sheet"]];
    case "lightClockSettings":
      return [["光影时钟", "/light-clock"], ["展览馆入口", "/exhibitions"]];
  }
}

export const GalleryFeaturePreview: UserViewComponent<{ origin: string; feature: GalleryFeatureKey }> = ({ options }) => {
  const { feature } = options;
  const store = useDocumentStore();
  const iframe = useRef<HTMLIFrameElement>(null);
  const [draft, setDraft] = useState<GalleryFeatureDocuments>();
  const [path, setPath] = useState("");
  const [ready, setReady] = useState(0);
  const [failed, setFailed] = useState(false);
  const choices = destinations(feature, draft ?? {}, path);
  const selected = choices.some(([, value]) => value === path) ? path : choices[0][1];
  const url = new URL(selected, options.origin);
  url.searchParams.set(pageDraftParameter, "1");
  url.searchParams.set(featureDraftParam, feature);
  const { href, origin } = url;
  const trusted = isPagePreviewOrigin(new URL(window.location.href), url);

  useLayoutEffect(() => {
    if (!trusted) return;
    const receive = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.origin !== origin || event.data?.feature !== feature) return;
      if (event.data.type === featureDraftReady) setReady(n => n + 1);
      // Only paths offered by destinations() can become an iframe URL.
      if (event.data.type === featureDraftNavigate && typeof event.data.path === "string") setPath(event.data.path);
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [feature, origin, trusted]);

  useEffect(() => {
    if (!trusted) return;
    const subscription = store.listenQuery(
      { fetch: galleryFeatureQuery([feature]), listen: '*[_id in [$id, "drafts." + $id] || _type in ["photo", "category", "mapRoute"]]' },
      { id: feature },
      { apiVersion: "2025-02-19", perspective: "drafts" },
    ).subscribe({
      next: (value: GalleryFeatureDocuments) => { setDraft(value); setFailed(false); },
      error: () => setFailed(true),
    });
    return () => subscription.unsubscribe();
  }, [store, feature, trusted]);

  useEffect(() => {
    if (!ready || !draft || !trusted) return;
    iframe.current?.contentWindow?.postMessage({
      type: featureDraftContent, feature, document: draft[feature] ?? null,
    }, origin);
  }, [ready, draft, trusted, feature, origin]);

  if (!trusted || failed) return (
    <Card padding={4} tone="caution"><Text>{failed ? "草稿读取失败，请重新打开预览。" : "请使用同源网站，或在本机同时运行 Studio 和网站。"}</Text></Card>
  );
  return (
    <Flex direction="column" height="fill">
      <Flex padding={3} gap={3} align="center" wrap="wrap">
        <Box>
          <Select aria-label="预览页面" value={selected} onChange={event => setPath(event.currentTarget.value)}>
            {choices.map(([label, value]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Box>
        <Text size={1}>{!draft ? "正在读取草稿…" : (feature === "atlasSettings" ? draft.atlasSettings?.title : draft[feature]) ? "草稿保存后自动更新" : "尚未保存，显示默认内容"}</Text>
      </Flex>
      <Box flex={1}>
        <iframe key={href} ref={iframe} title="页面草稿预览" src={href} referrerPolicy="origin"
          style={{ width: "100%", height: "100%", border: 0, display: "block" }} />
      </Box>
    </Flex>
  );
};
