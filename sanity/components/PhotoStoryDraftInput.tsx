import { Button, Card, Stack, Text, TextArea } from "@sanity/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useClient, useDocumentOperation, useEditState, useFormValue } from "sanity";
import { useRouter } from "sanity/router";

const clientOptions = { apiVersion: "2025-02-19" };
const contextFields = [
  "title", "caption", "altText", "date", "camera", "lens",
  "aperture", "shutter", "iso", "focalLength", "primarySubject", "subjects", "conditions",
] as const;

type Photo = Partial<Record<(typeof contextFields)[number], unknown>> & {
  _id?: string;
  aiEnabled?: boolean;
  aiLocation?: string;
  aiLocks?: { title?: boolean };
  aiClassification?: { storyId?: string };
  geo?: { visibility?: string };
  spot?: string;
  image?: { asset?: { _ref?: string } };
  place?: { _ref?: string };
};

type RequestStatus = {
  _rev: string;
  _updatedAt: string;
  runId: string;
  status: "queued" | "processing" | "complete" | "error";
  photoTitle?: string;
  storyId?: string;
  story?: { title?: string; aiPrompt?: string };
  error?: string;
};

function isPending(job: RequestStatus | null | undefined): job is RequestStatus & { status: "queued" | "processing" } {
  return job?.status === "queued" || job?.status === "processing";
}

function isExpired(job: RequestStatus) {
  return Date.now() - Date.parse(job._updatedAt) > 3 * 60_000;
}

export function PhotoStoryDraftInput() {
  const photo = useFormValue([]) as Photo | undefined;
  const id = photo?._id?.replace(/^drafts\./, "");
  return id && photo ? <PhotoStoryDraftForm key={id} id={id} photo={photo} /> : null;
}

function PhotoStoryDraftForm({ id, photo }: { id: string; photo: Photo }) {
  const client = useClient(clientOptions);
  const { published, ready } = useEditState(id, "photo");
  const { patch } = useDocumentOperation(id, "photo");
  const router = useRouter();
  const promptId = useId();
  const jobId = `drafts.ai-story-request-${id}`;
  const [job, setJob] = useState<RequestStatus | null>();
  const [prompt, setPrompt] = useState<string>();
  const [isSubmitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const dispatchedRun = useRef<string | undefined>(undefined);
  const assetId = photo.image?.asset?._ref;
  const title = typeof photo.title === "string" ? photo.title.trim() : "";
  const pending = isPending(job) && !isExpired(job);
  const writingPrompt = prompt ?? job?.story?.aiPrompt ?? "";
  const storyId = job?.status === "complete" ? job.storyId : photo.aiClassification?.storyId;
  const suggestedTitle = job?.status === "complete" ? job.photoTitle || job.story?.title : undefined;
  const disabled = photo.aiEnabled === false;

  const dispatch = useCallback((runId: string) => {
    if (dispatchedRun.current === runId) return;
    dispatchedRun.current = runId;
    void fetch("/api/photo-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "generateStoryDraft", id: jobId, runId }),
      keepalive: true,
    }).then(async (response) => {
      if (!response.ok) throw new Error("Failed to start the story request");
      const result = await response.json();
      if (result.status === "empty" && dispatchedRun.current === runId) dispatchedRun.current = undefined;
    }).catch(() => {
      if (dispatchedRun.current === runId) dispatchedRun.current = undefined;
    });
  }, [jobId]);

  useEffect(() => {
    const controller = new AbortController();
    let next: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await client.fetch<RequestStatus | null>(
          `*[_id == $jobId && _type == "photoStoryRequest"][0]{
            _rev,_updatedAt,runId,status,photoTitle,storyId,error,
            "story": coalesce(*[_id == "drafts." + ^.storyId][0], *[_id == ^.storyId][0]){title,aiPrompt}
          }`,
          { jobId },
          { perspective: "raw", signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setReadError(false);
        setJob(result);
        if (isPending(result) && !isExpired(result)) {
          if (result.status === "queued") dispatch(result.runId);
          next = setTimeout(load, 2000);
        }
      } catch {
        if (controller.signal.aborted) return;
        setReadError(true);
        next = setTimeout(load, 4000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(next);
    };
  }, [client, dispatch, jobId, refresh]);

  async function submit() {
    if (disabled || isSubmitting || pending || job === undefined || !published || !assetId || !title) return;
    setSubmitting(true);
    setError("");
    try {
      const request = {
        photoId: id,
        runId: crypto.randomUUID(),
        status: "queued" as const,
        prompt: writingPrompt.trim(),
        input: {
          ...Object.fromEntries(contextFields.map((field) => [field, photo[field]])),
          title,
          assetId,
          placeId: photo.aiLocation === "none" ? undefined : photo.place?._ref,
          spot: photo.aiLocation === "exact" && photo.geo?.visibility === "exact" ? photo.spot : undefined,
        },
      };
      const queued = job
        ? await client.patch(jobId).ifRevisionId(job._rev).set(request).unset(["error", "photoTitle", "storyId"]).commit()
        : await client.create({ _id: jobId, _type: "photoStoryRequest", ...request });
      setPrompt(request.prompt);
      setJob({ _rev: queued._rev, _updatedAt: queued._updatedAt, runId: request.runId, status: "queued" });
      dispatch(request.runId);
    } catch {
      setError("无法提交生成请求，请稍后重试。");
    } finally {
      setSubmitting(false);
      setRefresh((current) => current + 1);
    }
  }

  return (
    <Card border radius={2} padding={3}>
      <Stack space={3}>
        <Text size={1} muted>{disabled ? "在「内容分类」中允许 AI 处理后可生成手记。" :
          "会将缩略图、照片文字、拍摄参数、授权的地点及写作提示发给模型，生成照片名称建议和手记草稿。"}</Text>
        <label htmlFor={promptId}><Text size={1} weight="medium">写作提示（可选）</Text></label>
        <TextArea
          id={promptId}
          rows={2}
          maxLength={1000}
          placeholder="例如：写出我在海边等待光线时看到的变化。"
          value={writingPrompt}
          onChange={(event) => setPrompt(event.currentTarget.value)}
          disabled={disabled || isSubmitting || pending}
        />
        <div>
          <Button
            text={isSubmitting ? "正在提交…" : pending ? "正在生成…" : "AI 生成标题和手记草稿"}
            tone="primary"
            type="button"
            onClick={() => void submit()}
            disabled={disabled || job === undefined || !published || !title || !assetId || isSubmitting || pending}
          />
        </div>
        <div role="status" aria-live="polite">
          {readError && <Text size={1} muted>暂时无法读取生成状态，正在重试。</Text>}
          {!readError && job === undefined && <Text size={1} muted>正在读取生成状态…</Text>}
          {ready && !published && <Text size={1} muted>首次发布照片后即可生成手记。</Text>}
          {published && (!title || !assetId) && <Text size={1} muted>请填写照片名称并添加图片。</Text>}
          {pending && <Text size={1} muted>{job.status === "queued" ? "已排队，等待 AI 处理。" : "AI 正在拟标题和撰写手记。"}</Text>}
          {isPending(job) && !pending && <Text size={1}>生成超时，可以再次提交。</Text>}
          {(error || job?.error) && <Text size={1}>{error || job?.error}</Text>}
        </div>
        {storyId && (
          <Stack space={3}>
            {suggestedTitle && (
              <>
                <Text size={1}><strong>{job?.photoTitle ? "建议照片名称" : "上次生成的手记标题"}</strong> · {suggestedTitle}</Text>
                <div>
                  <Button mode="ghost" type="button"
                    text={photo.aiLocks?.title ? "照片名称已锁定" : suggestedTitle === title ? "已用作照片名称" : "应用为照片名称"}
                    disabled={photo.aiLocks?.title || suggestedTitle === title || Boolean(patch.disabled)}
                    onClick={() => patch.execute([{ set: { title: suggestedTitle } }])}
                  />
                </div>
              </>
            )}
            <div>
              <Button mode="ghost" tone="positive" text="打开生成的手记草稿" type="button"
                onClick={() => router.navigateIntent("edit", { type: "story", id: storyId })}
              />
            </div>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
