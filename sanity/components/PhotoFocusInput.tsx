import { tryGetImageAsset } from "@sanity/asset-utils";
import { Button, Card, Flex, Stack, Text } from "@sanity/ui";
import { useEffect, useRef, useState } from "react";
import {
  set, useClient, useDataset, useDocumentPairPermissions, useFormValue, useProjectId,
  type ImageCrop, type ImageValue, type ObjectInputProps,
} from "sanity";
import { coverPosition, imageHotspot, type PhotoFocus } from "../../src/lib/photoFocus";

type ImageProps = ObjectInputProps<ImageValue>;
type FocusRequest = {
  _type: string; _rev: string; _updatedAt: string; photoId: string; assetId: string;
  runId: string; status: "queued" | "processing" | "complete" | "error"; focalPoint?: PhotoFocus;
};

const currentRequest = `{
  "asset": coalesce(*[_type == "photo" && _id == "drafts." + $photoId][0],
                    *[_type == "photo" && _id == $photoId][0]).image.asset._ref,
  "job": *[_id == $id][0]{_type,_rev,_updatedAt,photoId,assetId,runId,status,focalPoint}
}`;

// Native image editing constrains the hotspot to any existing crop. Keep the
// crop intact and use exactly the same point for the preview and the patch.
function focusForCrop(point: PhotoFocus | undefined, crop?: ImageCrop) {
  if (!point || ![point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return;
  const next = imageHotspot(point);
  if (!crop) return next;
  const width = Math.min(next.width, 1 - crop.left - crop.right);
  const height = Math.min(next.height, 1 - crop.top - crop.bottom);
  if (!(width > 0 && height > 0)) return;
  return {
    ...next, width, height,
    x: Math.max(crop.left + width / 2, Math.min(1 - crop.right - width / 2, next.x)),
    y: Math.max(crop.top + height / 2, Math.min(1 - crop.bottom - height / 2, next.y)),
  };
}

function FocusPreview({ photoId, assetId, value, readOnly, onChange }: Pick<ImageProps, "value" | "readOnly" | "onChange"> & {
  photoId: string; assetId: string;
}) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const aiAllowed = useFormValue(["aiEnabled"]) !== false;
  const [access, checking] = useDocumentPairPermissions({ id: photoId, type: "photo", permission: "update" });
  const editable = !readOnly && !checking && access?.granted;
  const asset = tryGetImageAsset(assetId, { projectId: useProjectId(), dataset: useDataset() });
  const request = useRef<AbortController | null>(null);
  const lastRun = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [suggestion, suggest] = useState<ReturnType<typeof imageHotspot>>();
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => () => request.current?.abort(), []);
  if (!asset) return <Text size={1} muted>图片暂不可用，请检查图片资源。</Text>;
  const { width, height } = asset.metadata.dimensions;

  async function ask() {
    if (!aiAllowed || !editable || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
    setBusy(true);
    setError("");
    try {
      const id = "drafts.ai-focus-request-" + photoId;
      const { job, asset: stored } = await client.fetch<{ job?: FocusRequest; asset?: string }>(
        currentRequest, { id, photoId }, { perspective: "raw", useCdn: false, signal },
      );
      if (stored !== assetId) return setError("图片变更尚未同步，请在草稿保存后重试。");
      if (job && (job._type !== "photoFocusRequest" || job.photoId !== photoId)) {
        return setError("任务与当前照片不匹配，请检查后台记录。");
      }
      const current = job?.assetId === assetId && Date.now() - Date.parse(job._updatedAt) < 180_000;
      if (current && job.status === "processing") {
        lastRun.current = job.runId;
        return setError("这张照片正在分析，请稍后重试。");
      }

      // A lost response can be recovered without paying for a second analysis.
      let point = current && job.status === "complete" && job.runId === lastRun.current ? job.focalPoint : undefined;
      if (!point) {
        // A standalone Sanity dev server may return its HTML shell with 200.
        const api = await fetch("/api/photo-ai", { method: "HEAD", signal, cache: "no-store" });
        if (api.status !== 204) return setError("当前后台未接通 AI 服务，可在上方手动调整焦点。");
        signal.throwIfAborted();
        const queued = current && job.status === "queued";
        const runId = queued ? job.runId : crypto.randomUUID();
        lastRun.current = runId;
        if (!queued) {
          const fields = { photoId, assetId, runId, status: "queued" };
          if (job) await client.patch(id).ifRevisionId(job._rev).set(fields).unset(["focalPoint", "error"]).commit();
          else await client.create({ _id: id, _type: "photoFocusRequest", ...fields });
        }
        signal.throwIfAborted();
        const response = await fetch("/api/photo-ai", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal,
          body: JSON.stringify({ action: "suggestPhotoFocus", id, runId }),
        });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (result.status === "complete") point = result.focalPoint;
      }
      const focus = focusForCrop(point, value?.crop);
      if (!focus) throw new Error();
      if (!signal.aborted) suggest(focus);
    } catch (reason) {
      if (controller.signal.aborted) return;
      const status = (reason as { statusCode?: number })?.statusCode;
      setError(status === 401 || status === 403 ? "没有提交焦点任务的权限，请联系管理员。"
        : signal.aborted ? "分析超时，请重试。" : "未能获取焦点建议，请重试或手动调整。");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function preview(title: string, focus?: PhotoFocus, ratio=4/3) {
    return (
      <Stack space={2}>
        <Text size={1} muted>{title}</Text>
        <img loading="lazy" src={asset!.url + "?w=480&h=480&fit=max&auto=format" + (attempt ? "&retry=" + attempt : "")}
          alt={title} onError={() => setPreviewFailed(true)}
          style={{ display: "block", width: 120, height: 120/ratio, borderRadius: 3, objectFit: "cover",
            objectPosition: coverPosition(focus, width, height, ratio) }} />
      </Stack>
    );
  }

  return (
    <Card border padding={3} radius={2}>
      <Flex align="center" wrap="wrap" gap={3}>
        {!previewFailed && preview("手记封面 · 4:3", value?.hotspot)}
        {!previewFailed && suggestion && preview("AI 建议", suggestion)}
        <Stack space={3} flex={1} style={{ minWidth: 145 }}>
          <Flex gap={2} wrap="wrap">
            {previewFailed ? <Button text="重试加载预览" type="button" mode="ghost"
              onClick={() => { setAttempt(n => n + 1); setPreviewFailed(false); }} />
            : suggestion ? <>
              <Button type="button" tone="primary" disabled={!editable} text={value?.hotspot ? "替换当前焦点" : "应用建议"}
                onClick={() => { if (editable) onChange(set(suggestion, ["hotspot"])); suggest(undefined); }} />
              <Button type="button" mode="ghost" text="放弃" onClick={() => suggest(undefined)} />
            </> : <Button type="button" mode="ghost" tone="primary" disabled={!aiAllowed || !editable || busy}
              text={busy ? "正在分析…" : error ? "重试 AI 建议" : "AI 建议焦点"} onClick={() => void ask()} />}
          </Flex>
          <div role="status" aria-live="polite">
            <Text size={1} muted>{previewFailed ? "封面预览加载失败。" : !checking && !editable ? "当前照片为只读。"
              : !aiAllowed ? "AI 已关闭，可在上方手动调整焦点。"
              : error || (suggestion ? "应用后只更新草稿，可在上方手动调整。" : "可手动调整，也可将缩略图发给模型建议焦点。")}</Text>
          </div>
        </Stack>
      </Flex>
      {!previewFailed && <details style={{marginTop:12}}><summary style={{cursor:"pointer"}}>多比例构图参考</summary>
        <p style={{fontSize:13}}>按当前焦点模拟裁切。首页和影展实际版式随屏幕变化，发布前请检查页面预览。</p>
        <Flex wrap="wrap" gap={3} align="flex-start">
          {preview("首页 · 16:9", value?.hotspot, 16/9)}
          {preview("影展 · 3:2", value?.hotspot, 3/2)}
          {preview("分享 · 1.91:1", value?.hotspot, 1.91)}
          {preview("竖屏 · 4:5", value?.hotspot, 4/5)}
        </Flex>
      </details>}
    </Card>
  );
}

export function PhotoFocusInput(props: ImageProps) {
  const id = useFormValue(["_id"]);
  const photoId = typeof id === "string" ? id.replace(/^drafts\./, "") : "";
  const assetId = props.value?.asset?._ref;
  // Changing the asset, crop or manual focus discards even an in-flight suggestion.
  const key = JSON.stringify([photoId, assetId, props.value?.crop, props.value?.hotspot]);
  return (
    <Stack space={3}>
      {props.renderDefault(props)}
      {!assetId || props.value?._upload ? <Text size={1} muted>添加图片后可预览手记封面。</Text>
        : photoId && !photoId.startsWith("versions.") && <FocusPreview key={key} photoId={photoId} assetId={assetId}
            value={props.value} onChange={props.onChange} readOnly={props.readOnly} />}
    </Stack>
  );
}
