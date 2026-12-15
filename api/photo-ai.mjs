import { aiContext, modelImageUrl, photoChanges, photoModelRoute, storyStyle } from "../server/photo-ai-policy.mjs";
import { generateGiftNote } from "../server/photo-gift-note.mjs";
import { suggestMapLocation } from "../server/map-location.mjs";
import { parseMapSearch } from "../server/map-search.mjs";
import { mapSearchTimes } from "../server/map-search-times.mjs";

import { createProposal } from "../server/gallery-creation.mjs";
const apiVersion = "2025-02-19";

const subjects = [
  ["landscape", "风景"], ["mountain", "山体"], ["flower", "花朵"], ["plant", "植物"],
  ["forest", "森林"], ["architecture", "建筑"], ["city", "城市"], ["river", "河流"],
  ["ocean", "海洋"], ["sky", "天空"], ["road", "道路"], ["person", "人物"],
  ["object", "物件"], ["abstract", "抽象"],
];

const conditions = [
  ["sunrise", "日出"], ["sunset", "日落"], ["day", "白天"], ["night", "夜晚"],
  ["fog", "雾"], ["rain", "雨"], ["snow", "雪"], ["overcast", "阴天"],
];

const storySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string" },
    excerpt: { type: "string" },
    body: { type: "array", items: { type: "string" } },
  },
  required: ["title", "excerpt", "body"],
};

const storyDraftSchema = {
  ...storySchema,
  properties: { photoTitle: { type: "string" }, ...storySchema.properties },
  required: ["photoTitle", ...storySchema.required],
};

const focusInstruction = "为照片封面选择裁切时最应保留的主体中心，返回 focalPoint。以完整原图左上角为 (0,0)，右下角为 (1,1)，x 向右、y 向下，均为 0 到 1 的小数。不要按缩略图留白或预想的裁切区域换算。";
const pointSchema = {
  type: "object",
  additionalProperties: false,
  properties: { x: { type: "number" }, y: { type: "number" } },
  required: ["x", "y"],
};

const responseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    subjects: { type: "array", items: { type: "object", additionalProperties: false, properties: { value: { type: "string" }, confidence: { type: "number" } }, required: ["value", "confidence"] } },
    conditions: { type: "array", items: { type: "object", additionalProperties: false, properties: { value: { type: "string" }, confidence: { type: "number" } }, required: ["value", "confidence"] } },
    primarySubject: { type: ["string", "null"] },
    title: { type: "string" },
    altText: { type: "string" },
    caption: { type: ["string", "null"] },
    focalPoint: { ...pointSchema, type: ["object", "null"] },
    story: { ...storySchema, type: ["object", "null"] },
  },
  required: ["subjects", "conditions", "primarySubject", "title", "altText", "caption", "focalPoint", "story"],
};

function env(name, fallback = "") {
  return process.env[name]?.trim() || fallback;
}

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8").send(JSON.stringify(body));
}

function cleanJson(value) {
  return String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

function focalPoint(value) {
  const { x, y } = value ?? {};
  return [x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ? { x, y } : null;
}

function imageHotspot(point) {
  // Keep a non-empty rectangle fully inside the original at either edge.
  const centre = value => Math.max(0.001, Math.min(0.999, value));
  const size = value => Math.min(0.16, 2 * value, 2 * (1 - value));
  const x = centre(point.x), y = centre(point.y);
  return { _type: "sanity.imageHotspot", x, y, width: size(x), height: size(y) };
}

function readStory(story) {
  const body = Array.isArray(story?.body)
    ? story.body.filter((paragraph) => typeof paragraph === "string").map((paragraph) => paragraph.trim()).filter(Boolean).slice(0, 12)
    : [];
  if (!body.length || typeof story.title !== "string" || !story.title.trim() ||
      typeof story.excerpt !== "string" || !story.excerpt.trim()) {
    throw new ModelAttemptError("AI 返回的手记不完整，请重试。", "missing-story");
  }
  return {
    title: story.title.trim().slice(0, 160),
    excerpt: story.excerpt.trim().slice(0, 500),
    body,
  };
}

function normalize(result) {
  const subjectValues = new Set(subjects.map(([value]) => value));
  const conditionValues = new Set(conditions.map(([value]) => value));
  const normalizeList = (items, allowed, limit) => {
    const seen = new Set();
    return (Array.isArray(items) ? items : [])
      .map((item) => ({ value: typeof item?.value === "string" ? item.value : "", confidence: Number(item?.confidence) }))
      .filter((item) => allowed.has(item.value) && !seen.has(item.value))
      .map((item) => ({ ...item, confidence: Number.isFinite(item.confidence) ? Math.max(0, Math.min(1, item.confidence)) : 0 }))
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, limit);
  };
  const normalizedSubjects = normalizeList(result?.subjects, subjectValues, 5);
  const normalizedConditions = normalizeList(result?.conditions, conditionValues, 4);
  const primarySubject = subjectValues.has(result?.primarySubject) && normalizedSubjects.some((item) => item.value === result.primarySubject) ? result.primarySubject : null;
  return {
    subjects: normalizedSubjects,
    conditions: normalizedConditions,
    primarySubject,
    title: String(result?.title || "").trim().slice(0, 160),
    altText: String(result?.altText || "").trim().slice(0, 160),
    caption: typeof result?.caption === "string" ? result.caption.trim().slice(0, 800) : null,
    focalPoint: focalPoint(result?.focalPoint),
  };
}

function safePart(value) {
  return String(value || "photo").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70) || "photo";
}

function slugify(value, fallback) {
  const slug = String(value || "").normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 88);
  return slug || fallback;
}

function titleKey(title) {
  return String(title ?? "").normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, "");
}

function blocksFromStory(body, prefix) {
  return body.map((text, index) => ({
    _type: "block",
    _key: `${prefix}-${index}`,
    style: "normal",
    markDefs: [],
    children: [{ _type: "span", _key: `${prefix}-${index}-span`, marks: [], text }],
  }));
}

async function sanityRequest(pathname, init = {}) {
  const projectId = env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID"));
  const token = env("SANITY_WRITE_TOKEN", env("SANITY_AUTH_TOKEN"));
  if (!projectId || !token) throw new Error("Sanity server credentials are not configured");
  const response = await fetch(`https://${projectId}.api.sanity.io/v${apiVersion}${pathname.replace(/^\/v?\d{4}-\d{2}-\d{2}/, "")}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(`Sanity request failed (${response.status})`), { status: response.status });
  return payload;
}

async function sanityQuery(query, params = {}, perspective = "published") {
  const projectId = env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID"));
  const dataset = env("SANITY_STUDIO_DATASET", env("VITE_SANITY_DATASET", "production"));
  const token = env("SANITY_WRITE_TOKEN", env("SANITY_AUTH_TOKEN"));
  if (!projectId || !token) throw new Error("Sanity server credentials are not configured");
  const url = new URL(`https://${projectId}.api.sanity.io/v${apiVersion}/data/query/${dataset}`);
  url.searchParams.set("query", query);
  url.searchParams.set("perspective", perspective);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(`$${key}`, JSON.stringify(value));
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Sanity query failed (${response.status})`);
  return payload.result;
}

const upstreamBusy = [500, 502, 503, 504];

class ModelAttemptError extends Error {
  constructor(message, reason, { retryable = true } = {}) {
    super(message);
    this.reason = reason;
    this.retryable = retryable;
  }
}

function readModelResult(payload) {
  const output = Array.isArray(payload?.output) ? payload.output : [];
  const parts = output.flatMap((item) => Array.isArray(item?.content) ? item.content : []);
  if (parts.some((part) => part?.type === "refusal")) {
    throw new ModelAttemptError("AI 未能为这张照片生成内容，照片已保存。", "refusal", { retryable: false });
  }
  if (payload?.status === "incomplete") {
    throw new ModelAttemptError("AI 响应中途结束，请稍后重试 AI。", "incomplete-response");
  }

  const text = typeof payload?.output_text === "string" && payload.output_text.trim()
    ? payload.output_text
    : parts.filter((part) => part?.type === "output_text" && typeof part.text === "string").map((part) => part.text).join("");
  return JSON.parse(cleanJson(text));
}

function readClassification(result, generateStory) {
  if (typeof result?.title !== "string" || !result.title.trim() || typeof result?.altText !== "string" || !result.altText.trim()) {
    throw new ModelAttemptError("AI 返回的照片信息不完整，请稍后重试 AI。", "missing-fields");
  }
  return { ...normalize(result), story: generateStory ? readStory(result.story) : null };
}

function modelError(status) {
  if (upstreamBusy.includes(status)) return `AI 服务暂时不可用（${status}），请稍后重试 AI。`;
  if (status === 429) return "AI 服务达到使用限额（429），请稍后重试 AI。";
  if (status === 401 || status === 403) return `AI 服务拒绝访问（${status}），请检查服务端配置。`;
  return `AI 服务未能处理图片（${status}），可以在照片库重试。`;
}

async function requestModel({ endpoint, model: primaryModel, retryModel, detail }, request, parseResult, checkRetry) {
  const key = env("OPENAI_API_KEY");
  if (!key) throw new Error("AI 服务尚未配置，照片已保存。");

  for (let attempt = 0; ; attempt += 1) {
    if (attempt && checkRetry) await checkRetry();
    const model = attempt === 0 ? primaryModel : retryModel;
    // Leave room for the retry and the Sanity writes within the 60s function limit.
    const signal = AbortSignal.timeout(detail === "high" && attempt === 0 ? 25_000 : 20_000);
    const started = Date.now();
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, model }),
        signal,
        redirect: "error",
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new ModelAttemptError(modelError(response.status), "http", { retryable: upstreamBusy.includes(response.status) });
      }
      return { ...parseResult(readModelResult(await response.json())), model };
    } catch (error) {
      const failure = error instanceof ModelAttemptError ? error
        : signal.aborted || ["AbortError", "TimeoutError"].includes(error?.name)
          ? new ModelAttemptError("AI 响应超时，请稍后重试 AI。", "timeout")
          : error instanceof SyntaxError
            ? new ModelAttemptError("AI 返回的内容无法读取，请稍后重试 AI。", "invalid-json")
            : new ModelAttemptError("连接 AI 服务失败，请稍后重试 AI。", "connection");
      failure.model = model;
      const requestId = response?.headers.get("x-request-id");
      console.warn("Photo AI model attempt failed", {
        model,
        reason: failure.reason,
        status: response?.status,
        durationMs: Date.now() - started,
        ...(/^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|req_[a-z0-9]{6,64})$/i.test(requestId ?? "") ? { requestId } : {}),
      });
      if (attempt > 0 || !failure.retryable) throw failure;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
}

function storyInstructions(prompt) {
  // A photo task is not permission to share unrelated stories with the model.
  return storyStyle + (prompt ? "\n用户补充提示词：" + prompt : "");
}

function imageModelRequest(photo, instruction, name, schema, detail) {
  return {
    input: [{ role: "user", content: [{ type: "input_text", text: instruction }, { type: "input_image", image_url: modelImageUrl(photo.imageUrl, detail), detail }] }],
    text: { format: { type: "json_schema", name, strict: true, schema } },
  };
}

async function callModel(input, options, route) {
  const photo = aiContext(input);
  const locationText = [photo.place, photo.spot].filter(Boolean).join(" / ") || "未知";
  const storyTask = options.generateStory ? "请同时填写 story 的标题、摘要和分段正文。" + storyInstructions(options.prompt) : "只填写照片标签、标题及说明。story 必须为 null。";
  const instruction = `你是摄影档案的分类助手。请直接观察图片，并参考 EXIF 和地点信息。\n\n地点标签用于归档：${locationText}。不要把宽泛地点和具体拍摄点混淆。\n\n主体标签只能使用：${subjects.map(([value, title]) => `${value}（${title}）`).join(", ")}\n时间 / 天气标签只能使用：${conditions.map(([value, title]) => `${value}（${title}）`).join(", ")}\n\n原始标题：${photo.title || "未命名"}\n拍摄日期：${photo.date || "未知"}\n相机：${photo.camera || "未知"}\n镜头：${photo.lens || "未知"}\n光圈：${photo.aperture || "未知"}\n快门：${photo.shutter || "未知"}\nISO：${photo.iso || "未知"}\n焦距：${photo.focalLength || "未知"}\n\n${storyTask}`;
  return requestModel(route, imageModelRequest(photo, `${instruction}\n\n${focusInstruction}`, "photo_ai_result", responseSchema, route.detail),
    output => readClassification(output, options.generateStory));
}

async function claimRequest(job, dataset, unsetOnClaim) {
  const mutationPath = `/data/mutate/${dataset}`;
  const mutate = (mutations, options = "") => sanityRequest(mutationPath + options, {
    method: "POST",
    body: JSON.stringify({ mutations }),
  });
  const update = (revision, set, unset) => ({
    patch: { id: job._id, ifRevisionID: revision, set, ...(unset && { unset }) },
  });
  let claim;
  try {
    claim = await mutate([update(job._rev, { status: "processing" }, unsetOnClaim)], "?returnDocuments=true");
  } catch (error) {
    if ([404, 409].includes(error.status)) return null;
    throw error;
  }
  const revision = claim.results?.[0]?.document?._rev;
  if (!revision) throw new Error("Job claim did not return a revision");
  return (set, unset, additional = []) => mutate([update(revision, set, unset), ...additional]);
}

async function generateStoryDraft(job, dataset) {
  const skipped = { id: job._id, status: "skipped" };
  const finish = await claimRequest(job, dataset);
  if (!finish) return skipped;

  try {
    if (job.policy?.aiEnabled === false) throw new Error("这张照片已关闭 AI 处理。");
    const photo = aiContext({ ...job.input, ...job.policy });
    if (!job.photoExists) throw new Error("找不到已发布的来源照片。");
    if (!photo?.imageUrl || new URL(photo.imageUrl).hostname !== "cdn.sanity.io") {
      throw new Error("找不到照片的图片资源，请检查图片后重试。");
    }
    const context = [
      ["照片名称", photo.title], ["图片说明", photo.caption], ["替代文本", photo.altText],
      ["地点标签", photo.place], ["具体拍摄点", photo.spot],
      ["拍摄日期", photo.date], ["相机", photo.camera], ["镜头", photo.lens],
      ["光圈", photo.aperture], ["快门", photo.shutter], ["ISO", photo.iso], ["焦距", photo.focalLength],
      ["主主体", subjects.find(([key]) => key === photo.primarySubject)?.[1] ?? photo.primarySubject],
      ["主体标签", photo.subjects?.map((value) => subjects.find(([key]) => key === value)?.[1] ?? value).join("、")],
      ["时间和天气", photo.conditions?.map((value) => conditions.find(([key]) => key === value)?.[1] ?? value).join("、")],
    ].filter(([, value]) => value !== null && value !== undefined && value !== "")
      .map(([label, value]) => `${label}：${String(value).slice(0, 1000)}`).join("\n");
    const prompt = String(job.prompt ?? "").trim().slice(0, 1000);
    const instruction = `请观察图片，结合写作提示和照片信息，拟一个简短的新照片名称（photoTitle），并填写手记标题、摘要和分段正文（title、excerpt、body）。照片名称应体现提示的重点和画面细节，避免照抄当前名称或只改标点。\n\n${context}\n\n${storyInstructions(prompt)}`;
    const route = photoModelRoute("story");
    const story = await requestModel(
      route,
      imageModelRequest(photo, instruction, "photo_story_draft", storyDraftSchema, route.detail),
      (output) => {
        const result = readStory(output);
        const photoTitle = typeof output.photoTitle === "string" ? output.photoTitle.trim().slice(0, 160) : "";
        if (!titleKey(photoTitle) || titleKey(photoTitle) === titleKey(photo.title)) {
          throw new ModelAttemptError("AI 没有给出新的照片名称，请重试。", "missing-new-photo-title");
        }
        return { ...result, photoTitle };
      },
    );
    const storyId = `story-ai-${job.runId}`;
    const reference = { _type: "reference", _ref: job.photoId };
    const draft = {
      _id: `drafts.${storyId}`,
      _type: "story",
      title: story.title,
      slug: { _type: "slug", current: `${slugify(story.title, "photo-story").slice(0, 58)}-${job.runId}` },
      excerpt: story.excerpt,
      body: blocksFromStory(story.body, storyId),
      coverPhoto: reference,
      relatedPhotos: [{ ...reference, _key: "source-photo" }],
      sourcePhoto: reference,
      aiGenerated: true,
      aiModel: story.model,
      aiPrompt: prompt,
    };
    await finish({ status: "complete", storyId, photoTitle: story.photoTitle }, ["input", "prompt"], [{ createIfNotExists: draft }]);
    return { id: job._id, status: "complete", storyId };
  } catch (error) {
    const message = error instanceof Error ? error.message : "手记生成失败，请稍后重试。";
    try {
      await finish({ status: "error", error: message }, ["input", "prompt"]);
    } catch (mutationError) {
      if ([404, 409].includes(mutationError.status)) return skipped;
      throw mutationError;
    }
    return { id: job._id, status: "error", error: message };
  }
}

async function processStoryRequest(id, runId, dataset) {
  const job = await sanityQuery(`*[_type == "photoStoryRequest" && _id == $id && runId == $runId && status == "queued"][0]{
    _id,_rev,photoId,runId,prompt,
    "photoExists": defined(*[_type == "photo" && _id == ^.photoId][0]._id),
    "policy": coalesce(*[_type == "photo" && _id == "drafts." + ^.photoId][0],
      *[_type == "photo" && _id == ^.photoId][0]){aiEnabled,aiLocation,geo{visibility}},
    input {
      title, caption, altText, date, location, spot, camera, lens, aperture, shutter, iso, focalLength, primarySubject, subjects, conditions,
      "imageUrl": *[_type == "sanity.imageAsset" && _id == ^.assetId][0].url,
      "place": *[_type == "place" && _id == ^.placeId][0].title
    }
  }`, { id, runId }, "raw");
  if (!job) return { status: "empty" };
  return generateStoryDraft(job, dataset);
}

async function suggestPhotoFocus(id, runId, photoId, dataset) {
  // Select the editing document first. A superseded published asset must not
  // qualify when the editor replaced or removed the image in a draft.
  const job = await sanityQuery(`*[_type == "photoFocusRequest" && _id == $id && runId == $runId &&
    status == "queued" && photoId == $photoId && dateTime(_updatedAt) > dateTime(now()) - 180][0]{
      _id, _rev, assetId,
      "aiEnabled": coalesce(*[_type == "photo" && _id == "drafts." + $photoId][0],
                            *[_type == "photo" && _id == $photoId][0]).aiEnabled,
      "asset": coalesce(*[_type == "photo" && _id == "drafts." + $photoId][0],
                        *[_type == "photo" && _id == $photoId][0]).image.asset->{_id,_type,url}
    }`, { id, runId, photoId }, "raw");
  if (job?._id !== id || !job._rev || job.aiEnabled === false) return null;
  const finish = await claimRequest(job, dataset);
  if (!finish) return null;

  // Build the URL exclusively from our project and the actual Sanity asset ID.
  const match = typeof job.assetId === "string" && /^image-([a-zA-Z0-9_]{24,40}-[1-9]\d*x[1-9]\d*)-([a-z0-9]+)$/.exec(job.assetId);
  const project = env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID"));
  const imageUrl = match && `https://cdn.sanity.io/images/${project}/${dataset}/${match[1]}.${match[2]}`;
  if (!imageUrl || job.asset?._type !== "sanity.imageAsset" || job.asset._id !== job.assetId || job.asset.url !== imageUrl) {
    await finish({ status: "error", error: "图片已变更或不可用，请重新选择照片。" }, ["focalPoint"]);
    return null;
  }

  const route = photoModelRoute("vision");
  const request = imageModelRequest({ imageUrl }, focusInstruction, "photo_focus", {
    type: "object", additionalProperties: false, properties: { focalPoint: pointSchema }, required: ["focalPoint"],
  }, route.detail);
  let result;
  try {
    result = await requestModel(route, request, output => {
      const point = focalPoint(output?.focalPoint);
      if (!point) throw new ModelAttemptError("AI 未返回有效的照片焦点。", "invalid-focus");
      return { focalPoint: point };
    });
  } catch (error) {
    await finish({ status: "error", error: "未能识别照片焦点，请稍后重试。" }, ["focalPoint"]);
    throw error;
  }
  const suggestion = { status: "complete", focalPoint: result.focalPoint };
  await finish(suggestion, ["error"]);
  return suggestion;
}

const classificationFields = `_id,_rev,title,sourceFilename,subjects,conditions,primarySubject,altText,caption,
  date,camera,lens,aperture,shutter,iso,focalLength,aiEnabled,aiLocks,aiLocation,geo{visibility},
  "imageUrl": image.asset->url, "assetId": image.asset._ref, "hotspot": image.hotspot,
  "place": place->title, spot, aiClassification`;

async function processPhoto(photo, options) {
  const id = photo._id;
  const skipped = { id, status: "skipped" };
  if (photo.aiEnabled === false || photo.pending?.aiEnabled === false ||
      (photo.pending && (!photo.pending.assetId || photo.pending.assetId !== photo.assetId))) return skipped;
  const route = photoModelRoute(options.generateStory ? "story" : "vision");
  const mutationPath = `/data/mutate/${options.dataset}`;
  const mutate = (mutations, returnDoc = false) => sanityRequest(mutationPath + (returnDoc ? "?returnDocuments=true" : ""), {
    method: "POST", body: JSON.stringify({ mutations }),
  });
  const task = {
    runId: crypto.randomUUID(), startedAt: new Date().toISOString(),
    model: route.model, generateStory: options.generateStory, prompt: options.prompt || "",
    ...(photo.aiClassification?.storyId ? { storyId: photo.aiClassification.storyId } : {}),
  };
  let current;
  try {
    const claim = await mutate([{ patch: {
      id, ifRevisionID: photo._rev, set: { aiClassification: { ...task, status: "processing" } },
    } }], true);
    const revision = claim.results?.[0]?.document?._rev;
    if (!revision) throw new Error("AI 任务没有返回版本号。");
    current = { ...photo, _rev: revision };
  } catch (error) {
    if ([404, 409].includes(error.status)) return skipped;
    throw error;
  }
  let result, failure;
  try {
    result = await callModel(photo, options, route);
  } catch (error) {
    failure = error instanceof Error ? error.message : "AI 处理失败，请稍后重试。";
    if (error instanceof ModelAttemptError && error.model) task.model = error.model;
  }

  // Use the version returned by the claim on the fast path. On conflict read
  // the current record, preserve manual changes, and never repeat inference.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) {
      current = await sanityQuery(`*[_type == "photo" && _id == $id][0]{${classificationFields}}`, { id });
      if (!current || current.aiClassification?.status !== "processing" ||
          current.aiClassification?.runId !== task.runId) return skipped;
    }
    const error = current.aiEnabled === false ? "已关闭 AI，本次结果未应用。"
      : current.assetId !== photo.assetId ? "图片已更换，请重新分析当前图片。"
      : failure;
    const processedAt = new Date().toISOString();
    const aiClassification = error
      ? { ...task, status: "error", error, processedAt }
      : { ...task, model: result.model, status: "approved", subjects: result.subjects, conditions: result.conditions,
          primarySubject: result.primarySubject, title: result.title, altText: result.altText, caption: result.caption, processedAt };
    const set = { ...(!error && photoChanges(photo, current, result)), aiClassification };
    const mutations = [{ patch: { id, ifRevisionID: current._rev, set } }];
    if (!error && options.generateStory) {
      const storyId = `story-ai-${safePart(id)}`;
      const title = result.story.title;
      const reference = { _type: "reference", _ref: id };
      mutations.push({ createIfNotExists: {
        _id: "drafts." + storyId, _type: "story", title,
        slug: { _type: "slug", current: `${slugify(title, safePart(id)).slice(0, 80)}-${safePart(id).slice(-8)}` },
        excerpt: result.story.excerpt, coverPhoto: reference,
        relatedPhotos: [{ ...reference, _key: "source-photo" }], body: blocksFromStory(result.story.body, storyId),
        aiGenerated: true, aiModel: result.model, aiPrompt: task.prompt, sourcePhoto: reference,
      } });
      aiClassification.storyId = storyId;
    }
    const suggest = !error && result.focalPoint && current.assetId && !current.hotspot;
    let approval;
    try {
      approval = await mutate(mutations, !!suggest);
    } catch (reason) {
      if (reason.status === 404) return skipped;
      if (reason.status === 409 && attempt < 3) continue;
      throw reason;
    }
    if (error) return { id, status: "error", error };
    const approved = approval.results?.[0]?.document;
    if (suggest && approved?._id === id && approved._rev && approved.image?.asset?._ref === photo.assetId && !approved.image.hotspot) {
      try {
        await mutate([{ patch: { id, ifRevisionID: approved._rev, setIfMissing: { "image.hotspot": imageHotspot(result.focalPoint) } } }]);
      } catch (reason) {
        if (![404, 409].includes(reason.status)) console.warn("Photo AI optional hotspot was not saved");
      }
    }
    return { id, status: "approved" };
  }
}

export default async function handler(req, res) {
  // Standalone Studio can load without this function. Check before creating a private task.
  if (req.method === "HEAD") {
    res.setHeader("Cache-Control", "no-store");
    const available = env("OPENAI_API_KEY") && env("SANITY_WRITE_TOKEN", env("SANITY_AUTH_TOKEN"))
      && env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID"));
    return res.status(available ? 204 : 503).end();
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  let payload;
  try {
    payload = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) ?? {};
  } catch {
    return json(res, 400, { error: "Invalid JSON" });
  }
  try {
    const dataset = env("SANITY_STUDIO_DATASET", env("VITE_SANITY_DATASET", "production"));
    if (payload.action === "parseMapSearch") {
      res.setHeader("Cache-Control", "private, no-store");
      try {
        const route = photoModelRoute("vision");
        const result = await parseMapSearch(payload, {
          query: sanityQuery, claim: claimRequest, dataset, detail: route.detail,
          project: env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID")),
          captureTimes: () => mapSearchTimes(sanityQuery),
          ask: (request, parse, checkRetry) => requestModel(route, request, parse, checkRetry),
        });
        return result ? json(res, 200, result) : json(res, 409, { status: "expired" });
      } catch {
        return json(res, 502, { status: "error" });
      }
    }
    if (payload.action === "suggestMapLocation") {
      res.setHeader("Cache-Control", "private, no-store");
      try {
        const route = photoModelRoute("vision");
        const result = await suggestMapLocation(payload, {
          query: sanityQuery, claim: claimRequest, dataset, detail: route.detail,
          project: env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID")),
          subjects: subjects.map(([key]) => key), conditions: conditions.map(([key]) => key),
          ask: (image, instruction, schema, parse) => requestModel(route, {
            ...imageModelRequest({ imageUrl: image }, instruction, "photo_scene", schema, route.detail), store: false,
          }, parse),
        });
        return result ? json(res, 200, result) : json(res, 409, { status: "expired" });
      } catch {
        return json(res, 502, { status: "error" });
      }
    }
    if (payload.action === "generateGiftNote") {
      res.setHeader("Cache-Control", "no-store");
      try {
        const route = photoModelRoute("vision");
        const result = await generateGiftNote(payload, {
          query: sanityQuery, claim: claimRequest, dataset,
          project: env("SANITY_STUDIO_PROJECT_ID", env("VITE_SANITY_PROJECT_ID")),
          ask: (imageUrl, instruction, schema, parse) => requestModel(route, imageModelRequest(
            { imageUrl }, instruction, "photo_gift_note", schema, route.detail,
          ), parse),
        });
        return result ? json(res, result.status === "complete" ? 200 : 422, result)
          : json(res, 409, { status: "expired" });
      } catch {
        return json(res, 502, { status: "error" });
      }
    }
    if (payload.action === "createGalleryProposal") {
      res.setHeader("Cache-Control", "no-store");
      try {
        const result = await createProposal(payload, dataset, {
          query: sanityQuery, claim: claimRequest, context: aiContext,
          imageUrl: modelImageUrl,
          ask: requestModel,
        });
        return result ? json(res, 200, result) : json(res, 409, { status: "expired" });
      } catch {
        return json(res, 502, { status: "error" });
      }
    }
    if (payload.action === "suggestPhotoFocus") {
      res.setHeader("Cache-Control", "no-store");
      const { id, runId } = payload;
      const photoId = typeof id === "string" && /^drafts\.ai-focus-request-([a-zA-Z0-9_][a-zA-Z0-9._-]{0,103})$/.exec(id)?.[1];
      if (!photoId || /^(drafts|versions)\.|\.\.|\.$/.test(photoId) || Object.keys(payload).length !== 3 ||
          typeof runId !== "string" || !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(runId)) {
        return json(res, 401, { error: "Unauthorized" });
      }
      try {
        const suggestion = await suggestPhotoFocus(id, runId, photoId, dataset);
        if (suggestion) return json(res, 200, suggestion);
      } catch (error) {
        if (![404, 409].includes(error.status)) return json(res, 502, { error: "未能识别照片焦点，请稍后重试。" });
      }
      return json(res, 409, { error: "请求已失效，请重新选择照片。" });
    }
    if (payload.action === "generateStoryDraft") {
      const { id, runId } = payload;
      if (typeof id !== "string" || !/^drafts\.ai-story-request-[a-zA-Z0-9._-]{1,104}$/.test(id) ||
          typeof runId !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(runId)) {
        return json(res, 401, { error: "Unauthorized" });
      }
      // Only a Studio user with write access can queue the private document that holds this key.
      res.setHeader("Cache-Control", "no-store");
      return json(res, 200, await processStoryRequest(id, runId, dataset));
    }
    const expectedSecret = env("AI_WEBHOOK_SECRET");
    if (!expectedSecret) return json(res, 500, { error: "AI_WEBHOOK_SECRET is not configured" });
    if (req.headers["x-ai-webhook-secret"] !== expectedSecret) return json(res, 401, { error: "Unauthorized" });
    const photoId = payload.photoId || payload._id || payload.documentId;
    // Only the published document can be claimed. A draft may veto a task or
    // narrow the context, never supply a new asset or grant more permission.
    const filter = `_type == "photo" && aiEnabled != false && aiClassification.status == "queued" &&
      !(_id in path("drafts.**")) && !(_id in path("versions.**")) &&
      !defined(*[_id == "drafts." + ^._id && (aiEnabled == false || !defined(image.asset._ref) ||
        image.asset._ref != ^.image.asset._ref)][0]._id)`;
    const pick = photoId ? `*[${filter} && _id == $id][0]` : `*[${filter}] | order(_createdAt asc)[0]`;
    const query = `${pick}{${classificationFields},
      "pending": *[_id == "drafts." + ^._id][0]{aiEnabled, aiLocation, geo{visibility}, "assetId": image.asset._ref}
    }`;
    const photo = await sanityQuery(query, photoId ? { id: photoId } : {}, "raw");
    if (!photo) return json(res, 200, { status: "empty" });
    // Task Center requeues the original classification, including any existing story link.
    const { generateStory, storyId, prompt } = photo.aiClassification ?? {};
    const result = await processPhoto(photo, { dataset, prompt, generateStory: generateStory === true && !storyId });
    return json(res, 200, result);
  } catch (error) {
    return json(res, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}
