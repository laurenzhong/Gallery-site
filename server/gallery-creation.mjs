import { photoModelRoute, storyStyle } from "./photo-ai-policy.mjs";

// Only an editor can create the private, short-lived request. No prompt, URL
// or photo identifier is accepted from an unauthenticated HTTP request.
const fields = { title: { type: "string" }, excerpt: { type: "string" } };
const position = { type: "integer" };
function object(properties) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
const schemas = {
  story: object({ ...fields, cover: position, body: { type: "array", items: { type: "string" } } }),
  exhibition: object({
    ...fields,
    english: { type: "string" },
    cover: position,
    chapters: {
      type: "array",
      items: object({ title: { type: "string" }, frames: { type: "array", items: position } }),
    },
  }),
};

export function parseCreation(mode, raw, photos) {
  const text = (value, limit) => {
    if (typeof value !== "string" || !value.trim()) throw new Error("Missing text");
    return value.trim().slice(0, limit);
  };
  const photo = n => {
    if (!Number.isInteger(n) || n < 1 || n > photos.length) throw new Error("Unknown photo");
    return photos[n - 1];
  };
  const common = {
    title: text(raw.title, mode === "story" ? 120 : 28),
    excerpt: text(raw.excerpt, 160),
    cover: photo(raw.cover)._id,
  };
  if (mode === "story") {
    const body = raw.body.slice(0, 12).map(p => text(p, 1000));
    if (!body.length) throw new Error("No paragraphs");
    return { ...common, body, photos: photos.map(p => p._id) };
  }
  const seen = new Set();
  const chapters = raw.chapters
    .slice(0, 8)
    .map((c, i) => ({
      _key: "chapter-" + i,
      title: text(c.title, 60),
      frames: c.frames
        .map(photo)
        .filter(p => {
          if (seen.has(p.asset)) return false;
          seen.add(p.asset);
          return true;
        })
        .map(p => p._id),
    }))
    .filter(c => c.frames.length);
  if (seen.size < 2) throw new Error("Too few distinct photos");
  return { ...common, english: text(raw.english, 70), chapters };
}

export async function createProposal({ id, runId }, dataset, services) {
  if (
    typeof runId !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(runId) ||
    id !== "drafts.studio-creation-" + runId
  )
    return null;
  const { query, claim, ask, imageUrl, context } = services;
  const job = await query(
    `*[_type == "galleryCreationRequest" && _id == $id && runId == $runId &&
    consent == true && status == "queued" && dateTime(_updatedAt) > dateTime(now()) - 180][0]{
    _id, _rev, mode, prompt, ids, selectedRevisions,
    "photos": *[_type == "photo" && _id in ^.ids && aiEnabled != false && isHidden != true &&
      !defined(*[_id == "drafts." + ^._id && (aiEnabled == false || isHidden == true)][0]._id) &&
      category->isVisible != false && !(_id in path("drafts.**")) && !(_id in path("versions.**"))]{
      _id, _rev, "asset": image.asset._ref, "src": image.asset->url, date, "at": image.asset->metadata.exif.DateTimeOriginal,
      aiLocation, geo{visibility}, "place": place->title, spot,
      "pending": *[_id == "drafts." + ^._id][0]{aiLocation,geo{visibility},"asset":image.asset._ref}
    }
  }`,
    { id, runId },
    "raw"
  );
  if (
    !job ||
    !Object.hasOwn(schemas, job.mode) ||
    !Array.isArray(job.ids) ||
    new Set(job.ids).size !== job.ids.length ||
    job.ids.length < 2 ||
    job.ids.length > 24
  )
    return null;
  const finish = await claim(job, dataset);
  if (!finish) return null;
  try {
    const photos = job.ids.map(key => job.photos.find(p => p._id === key));
    if (
      photos.some(
        (p, i) =>
          !p?.asset ||
          !p._rev ||
          p._rev !== job.selectedRevisions?.[i] ||
          (p.pending && p.pending.asset !== p.asset) ||
          !/^https:\/\/cdn\.sanity\.io\/images\//.test(p.src)
      )
    )
      throw new Error("Unavailable or changed image");
    if (new Set(photos.map(p => p.asset)).size !== photos.length) throw new Error("Duplicate image");
    const purpose =
      job.mode === "story"
        ? `${storyStyle}按提供的照片顺序写一篇手记，含标题、摘要和若干段正文。用照片之间的变化串起段落，避免逐张罗列。`
        : "策划一场摄影展。返回中文展名（28字内）、英文展名、开场介绍（160字内）和有序的中文章节。按主题筛选并编排，避免相似或重复的照片，保留至少两张。";
    const content = [
      {
        type: "input_text",
        text:
          purpose +
          "照片序号从1开始。选一张封面，所有照片只用输入序号引用。请勿在文案写出精确坐标。编辑要求：" +
          String(job.prompt || "").slice(0, 800),
      },
    ];
    photos.forEach((p, i) => {
      const { place, spot } = context(p);
      const pending = p.pending
        ? context({ ...p, aiLocation: p.pending.aiLocation, geo: p.pending.geo })
        : { place, spot };
      content.push(
        {
          type: "input_text",
          text: [i + 1, p.at || p.date, pending.place && place, pending.spot && spot].filter(Boolean).join(" · "),
        },
        // A single proposal can include up to 24 images. Keep its input bounded.
        { type: "input_image", image_url: imageUrl(p.src), detail: "low" }
      );
    });
    const proposal = await ask(
      photoModelRoute(job.mode),
      {
        input: [{ role: "user", content }],
        text: {
          format: { type: "json_schema", name: "gallery_project", strict: true, schema: schemas[job.mode] },
        },
      },
      value => parseCreation(job.mode, value, photos)
    );
    await finish({ status: "complete", proposal: JSON.stringify(proposal), revisions: photos.map(p => p._rev) });
    return { status: "complete" };
  } catch {
    await finish({ status: "error" });
    return { status: "error" };
  }
}
