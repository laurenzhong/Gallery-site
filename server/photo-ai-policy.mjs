function imageDetail(value, fallback) {
  const detail = value?.trim();
  return ["low", "auto", "high"].includes(detail) ? detail : fallback;
}

export function photoModelRoute(purpose, config = process.env) {
  const endpoint = config.OPENAI_API_ENDPOINT?.trim() ||
    `${(config.OPENAI_BASE_URL?.trim() || "https://api.openai.com").replace(/\/$/, "")}/v1/responses`;
  const vision = config.OPENAI_VISION_MODEL?.trim() || "gpt-4o-mini";
  // The gateway's model names are not portable to other Responses providers.
  const speedance = URL.parse(endpoint)?.hostname === "speedance.pro";
  const sol = speedance && vision === "gpt-6.1-sol";
  const visionFallback = config.OPENAI_VISION_FALLBACK_MODEL?.trim() || (sol ? "gpt-5.6-sol" : vision);
  if (purpose !== "story") {
    const detail = imageDetail(config.OPENAI_VISION_IMAGE_DETAIL, speedance ? "high" : "low");
    return { endpoint, model: vision, retryModel: visionFallback, detail };
  }

  const model = config.OPENAI_STORY_MODEL?.trim() || (sol ? "gpt-6.3-astra" : vision);
  const retryModel = config.OPENAI_STORY_FALLBACK_MODEL?.trim() || (model === vision ? visionFallback : vision);
  const detail = imageDetail(config.OPENAI_STORY_IMAGE_DETAIL, speedance ? "high" : model === vision ? "low" : "auto");
  return { endpoint, model, retryModel, detail };
}

export function modelImageUrl(source, detail) {
  if (!source) throw new Error("缺少图片资源，请在照片库检查图片后重试 AI。");
  const url = new URL(source);
  if (url.hostname === "cdn.sanity.io") {
    url.search = "?w=1400&h=1400&fit=max&fm=jpg";
    if (detail === "high") url.searchParams.set("q", "90");
  }
  return url.href;
}

export const storyStyle = "用第一人称写中文摄影手记。顺着作者提示，写出画面中可辨认的光线、构图或物件，语言具体、克制。" +
  "标题点出画面独有的细节，摘要不重复标题。仅依据画面和作者提供的事实，不猜测具体地名，不虚构旅程、等待时长、人物关系、对白或心理活动。" +
  "没有现场经历可写时，停留在看得见的细节上。";

// The website's map setting and consent to send information to a model are
// independent. Never include the raw EXIF location string or coordinates.
export function aiContext(photo) {
  const { geo, location: _location, place, spot, pending, ...context } = photo;
  const level = photo.aiLocation ?? "place";
  const draftLevel = pending ? pending.aiLocation ?? "place" : level;
  const permitted = value => ["place", "exact"].includes(value);
  if (photo.aiEnabled === false || pending?.aiEnabled === false || !permitted(level) || !permitted(draftLevel)) return context;
  const exact = level === "exact" && geo?.visibility === "exact" &&
    (!pending || (draftLevel === "exact" && pending.geo?.visibility === "exact"));
  return {
    ...context, place,
    ...(exact ? { spot } : {}),
  };
}

export function photoChanges(original, current, result) {
  const locks = current.aiLocks ?? {};
  const changes = {};
  if (!locks.tags) {
    const merge = (field, limit) => {
      const live = current[field] ?? [];
      // A tag explicitly removed while inference ran must stay removed.
      const removed = new Set((original[field] ?? []).filter(value => !live.includes(value)));
      const additions = (result[field] ?? []).map(item => item.value).filter(value => !removed.has(value));
      return [...new Set([...live, ...additions])].slice(0, limit);
    };
    changes.subjects = merge("subjects", 5);
    changes.conditions = merge("conditions", 4);
    if (!current.primarySubject && current.primarySubject === original.primarySubject &&
        result.primarySubject && changes.subjects.includes(result.primarySubject)) {
      changes.primarySubject = result.primarySubject;
    }
  }
  const basename = String(current.sourceFilename || "").replace(/\.[^.]+$/, "");
  for (const key of ["title", "altText", "caption"]) {
    if (locks[key] || !result[key] || original[key] !== current[key]) continue;
    if (!current[key] || (key !== "caption" && current[key] === basename)) changes[key] = result[key];
  }
  return changes;
}
