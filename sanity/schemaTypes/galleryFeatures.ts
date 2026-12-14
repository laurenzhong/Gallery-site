import { defineArrayMember, defineField, defineType, getPublishedId, type InitialValueResolverContext, type Path, type ValidationContext } from "sanity";
import { ArchiveColourInput } from "../components/ArchiveColourInput";
import { atlasDefaults } from "../../src/lib/atlasSettings";
import type {FeatureDate,FeaturePhoto} from "../../src/lib/galleryFeatureDefaults";
import {visiblePhoto} from "../../src/lib/featurePhotoFilter";
import { photoReference, photoReferenceArray } from "./photoReference";

const photo = { ...photoReference, options: { disableNew: true, filter: visiblePhoto } };
const photos = { ...photoReferenceArray, of: [defineArrayMember(photo)] };

type Ref = { _ref?: string };
type GalleryDocument = {
  _id?: string;
  _type?: string;
  editions?: { isHidden?: boolean; cover?: Ref; chapters?: { frames?: Ref[] }[] }[];
  months?: { month?: string; main?: Ref; other?: Ref }[];
  cover?: Ref;
  opening?: Ref;
  reel?: Ref[];
  trailCover?: Ref;
  stations?: { photo?: Ref }[];
};

type Selection = { id: string; path: Path; uniqueIn?: string; month?: string; needsTime?: boolean };
type PublicPhoto = FeatureDate & { _id: string };

// Resolve all selections in a single published read, including references pasted
// into the form. Distinct photo documents can point at the same original.
async function validateGalleryDocument(value: GalleryDocument | undefined, context: ValidationContext) {
  if (!value) return true;
  if (value._id && getPublishedId(value._id) !== value._type) {
    return value._type === "atlasSettings" ? "请从「地图」打开「地图与路线跟读」。" : "请从「页面内容」打开对应的固定文档。";
  }
  const selections: Selection[] = [];
  function add(ref: Ref | undefined, path: Path, options?: Partial<Selection>) {
    if (ref?._ref) selections.push({ id: ref._ref, path, ...options });
  }

  value.editions?.forEach((edition, i) => {
    if (edition.isHidden) return;
    add(edition.cover, ["editions", i, "cover"]);
    edition.chapters?.forEach((chapter, j) => chapter.frames?.forEach((frame, k) =>
      add(frame, ["editions", i, "chapters", j, "frames", k], { uniqueIn: "edition-" + i })));
  });
  value.months?.forEach(({ month, main, other }, i) => {
    add(main, ["months", i, "main"], { month, uniqueIn: month });
    add(other, ["months", i, "other"], { month, uniqueIn: month });
  });
  add(value.cover, ["cover"]);
  add(value.opening, ["opening"], { needsTime: true });
  value.reel?.forEach((frame, i) => add(frame, ["reel", i], { needsTime: true, uniqueIn: "reel" }));
  add(value.trailCover, ["trailCover"]);
  value.stations?.forEach((station, i) => add(station.photo, ["stations", i, "photo"], { uniqueIn: "stations" }));
  if (!selections.length) return true;
  const {featureCaptureDate, featureDateFields, hasClockTime} = await import("../../src/lib/galleryFeatureDefaults");

  const client = context.getClient({ apiVersion: "2025-02-19" });
  const records = await client.fetch<PublicPhoto[]>(
    `*[_id in $ids && _type == "photo" && ${visiblePhoto}]{_id, ${featureDateFields}}`,
    { ids: [...new Set(selections.map(item => item.id))] },
    { perspective: "published", useCdn: false },
  );
  const byId = new Map(records.map(row => [row._id, row]));
  const seen = new Set<string>();
  const errors: { path: Path; message: string }[] = [];
  for (const { id, path, uniqueIn, month, needsTime } of selections) {
    const record = byId.get(id);
    if (!record?.hash) {
      errors.push({ path, message: "请选择已发布、未隐藏且有图片的照片，并检查所属分类是否公开。" });
      continue;
    }
    const key = uniqueIn + ":" + record.hash;
    if (uniqueIn && seen.has(key)) errors.push({ path, message: "这张照片已被选过，请换一张。" });
    seen.add(key);
    const at = featureCaptureDate(record);
    if (month && at?.slice(0, 7) !== month) {
      errors.push({ path, message: `请选择归档中拍摄于 ${month} 的照片。` });
    }
    if (needsTime && !hasClockTime(at)) {
      errors.push({ path, message: "此照片缺少有效的拍摄时刻，请从光影时钟收录的照片中选择。" });
    }
  }
  return errors.length ? errors : true;
}

function label(name: string, title: string, max: number, fieldset?: string) {
  return defineField({
    name, title, type: "string", fieldset,
    validation: rule => rule.required().max(max).custom(value => !!value?.trim() || "请填写文字。"),
  });
}

const chapter = defineArrayMember({
  name: "exhibitionChapter", type: "object", title: "章节",
  fields: [
    label("title", "章节标题", 60),
    defineField({
      name: "frames", title: "展出照片", ...photos,
      description: "拖动照片调整阅读顺序，同一场展览中每张照片只能出现一次。",
      validation: rule => rule.required().min(1).unique(),
    }),
  ],
  preview: {
    select: { title: "title", frames: "frames", media: "frames.0.image" },
    prepare: ({ title, frames, media }) => ({
      title: title || "新章节", subtitle: `${Object.keys(frames || {}).length} 张照片`, media,
    }),
  },
});

const edition = defineArrayMember({
  name: "exhibitionEdition", type: "object", title: "展览",
  fields: [
    label("name", "中文展名", 28),
    label("title", "英文展名", 70),
    defineField({
      name: "id", title: "展览链接标识", type: "string",
      description: "如 blue 对应 /exhibition?set=blue。链接分享后请保留原标识。",
      validation: rule => rule.required().max(64).custom(value =>
        (!!value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) || "请用小写英文字母或数字，单词间可用短横线连接。"),
    }),
    defineField({
      name: "introduction", title: "开场介绍", type: "text", rows: 3,
      validation: rule => rule.required().max(160).custom(value => !!value?.trim() || "请填写开场介绍。"),
    }),
    defineField({ name: "caption", title: "展览短句（未填介绍时显示）", type: "string", validation: rule => rule.max(60) }),
    defineField({ name: "cover", title: "展览封面", ...photo, validation: rule => rule.required() }),
    defineField({
      name: "sound", title: "环境音", type: "string", initialValue: "surf",
      options: { layout: "radio", direction: "horizontal", list: [
        { title: "海浪", value: "surf" }, { title: "风声", value: "wind" },
      ] },
      validation: rule => rule.required().custom(value => value === "surf" || value === "wind" || "请选择海浪或风声。"),
    }),
    defineField({
      name: "chapters", title: "展览章节", type: "array", of: [chapter],
      description: "拖动章节调整展览顺序。", validation: rule => rule.required().min(1),
    }),
    defineField({ name: "isHidden", title: "隐藏此展览", type: "boolean", initialValue: false }),
  ],
  preview: {
    select: { name: "name", id: "id", chapters: "chapters", media: "cover.image", hidden: "isHidden" },
    prepare: ({ name, id, chapters, media, hidden }) => ({
      title: name || "新展览",
      subtitle: `${hidden ? "已隐藏 · " : ""}${chapters?.length ?? 0} 章 · ${id ? "/exhibition?set=" + id : "待填写链接标识"}`,
      media,
    }),
  },
});

const exhibitionProgram = defineType({
  name: "exhibitionProgram", type: "document", title: "展览馆与首页推荐",
  validation: rule => rule.custom(validateGalleryDocument),
  fields: [
    label("title", "展览馆标题", 36),
    defineField({
      name: "showOnHome", title: "首页推荐展览", type: "boolean", initialValue: true,
      description: "展览页直接打开首场可见展览。首页按编排顺序自动轮播，全部隐藏时不显示推荐。",
    }),
    defineField({
      name: "editions", title: "展览列表", type: "array", of: [edition], description: "拖动展览调整顺序，点击封面编辑章节和照片。",
      validation: rule => rule.required().min(1).custom(value => {
        const ids = (value as { id?: string }[] | undefined)?.map(item => item.id).filter(Boolean) ?? [];
        return ids.length === new Set(ids).size || "每场展览的链接标识必须唯一，隐藏的展览也要保留原链接。";
      }),
    }),
  ],
  preview: { select: { title: "title", media: "editions.0.cover.image" } },
});

const yearbookSettings = defineType({
  name: "yearbookSettings", type: "document", title: "摄影年鉴",
  validation: rule => rule.custom(validateGalleryDocument),
  fields: [
    label("title", "年份旁的年鉴标题", 32),
    label("bookTitle", "摄影书标题", 24),
    defineField({
      name: "defaultYear", title: "默认年份", type: "number",
      description: "留空或该年没有照片时显示最新年份。带年份的分享链接仍会打开指定年份。",
      validation: rule => rule.integer().min(1000).max(9999),
    }),
    defineField({ name: "showPlaces", title: "显示拍摄地点", type: "boolean", initialValue: true }),
    defineField({ name: "showPalette", title: "显示这一年的颜色", type: "boolean", initialValue: true }),
    defineField({
      name: "months", title: "指定月度选片", type: "array",
      description: "只添加想手动选片的月份。其余月份由归档自动选片，拍摄统计仍基于全年照片。",
      of: [defineArrayMember({
        name: "yearbookMonth", type: "object", title: "月份",
        fields: [
          defineField({
            name: "month", title: "拍摄月份", type: "string", placeholder: "2026-04",
            validation: rule => rule.required().custom(value =>
              (!!value && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)) || "请按年和月填写，如 2026-04。"),
          }),
          defineField({
            name: "main", title: "主照片", ...photo, description: "请按照片档案中的拍摄日期选择当月照片。",
            validation: rule => rule.required(),
          }),
          defineField({
            name: "other", title: "副照片", ...photo, description: "请选同月的另一张照片，留空时自动搭配。",
          }),
        ],
        preview: {
          select: { title: "month", media: "main.image", main: "main.title", other: "other.title" },
          prepare: ({ title, media, main, other }) => ({
            title: title || "新月份", subtitle: [main || "待选主照片", other || "自动搭配"].join(" · "), media,
          }),
        },
      })],
      validation: rule => rule.custom(value => {
        const months = (value as { month?: string }[] | undefined)?.map(item => item.month).filter(Boolean) ?? [];
        return months.length === new Set(months).size || "同一月份只能指定一次，请合并重复月份。";
      }),
    }),
  ],
  preview: { select: { title: "title", subtitle: "bookTitle" } },
});

const archiveSettings = defineType({
  name: "archiveSettings", type: "document", title: "归档视图 · 颜色与底片册",
  validation: rule => rule.custom(validateGalleryDocument),
  fields: [
    label("yearbookLabel", "年鉴入口文字", 24),
    label("timelineLabel", "时间排序文字", 18),
    label("colourLabel", "颜色排序文字", 18),
    label("sheetLabel", "底片册名称", 24),
    defineField({
      name: "density", title: "底片册默认密度", type: "number",
      description: "1 最疏，5 最密。访客可自行调节，分享链接中的密度优先。",
      options: { list: [1, 2, 3, 4, 5], layout: "radio", direction: "horizontal" },
      validation: rule => rule.required().integer().min(1).max(5),
    }),
    defineField({
      name: "palette", title: "自定义归档色带", type: "array",
      description: "选择或输入 2 至 12 种颜色，拖动可调整顺序。清空后根据归档照片自动生成。",
      of: [defineArrayMember({
        type: "string", placeholder: "#6ca6e9", components: { input: ArchiveColourInput },
      })],
      validation: rule => rule.max(12).custom(value => {
        if (!value?.length) return true;
        if (value.length < 2) return "请至少选择两种颜色，或清空色带。";
        const colours = value as string[];
        if (colours.some(item => !/^#[\da-f]{6}$/i.test(item))) return "请使用六位十六进制色值，如 #6ca6e9。";
        return new Set(colours.map(item => item.toLowerCase())).size === colours.length || "色带中有重复的颜色。";
      }),
    }),
  ],
  preview: { prepare: () => ({ title: "归档视图 · 颜色与底片册" }) },
});

const lightClockSettings = defineType({
  name: "lightClockSettings", type: "document", title: "光影时钟",
  validation: rule => rule.custom(validateGalleryDocument),
  fields: [
    label("title", "英文标题", 32),
    label("name", "中文标题", 18),
    label("caption", "时钟简介与分享摘要", 60),
    defineField({ name: "cover", title: "时钟分享封面", ...photo, validation: rule => rule.required() }),
    defineField({
      name: "opening", title: "打开时钟时显示的照片", ...photo,
      description: "请选择有拍摄时刻的归档照片。通过照片分享链接打开时，以链接指定的照片为准。",
    }),
    defineField({
      name: "reel", title: "一分钟放映选片", ...photos,
      description: "选择至少两张有拍摄时刻的照片，放映时按一天中的时间排序。清空后自动选取 20 帧。",
      validation: rule => rule.unique().custom(value => value?.length !== 1 || "请选择至少两张照片，或清空后自动选片。"),
    }),
    defineField({ name: "showSolar", title: "显示拍摄地日照", type: "boolean", initialValue: true }),
    defineField({ name: "showNear", title: "显示相邻时刻", type: "boolean", initialValue: true }),
  ],
  preview: { select: { title: "name", subtitle: "title", media: "cover.image" } },
});

// Area boundaries and GPX stops belong to the map. Only labels, order and
// reading material are editorial. Check the identifiers even for pasted data.
function fixedAtlasIds(defaults: { id: string }[], message: string) {
  return (value: unknown[] | undefined) => {
    const ids = new Set(value?.map(item => (item as { id?: string } | null)?.id));
    return (value?.length === defaults.length && defaults.every(item => ids.has(item.id))) || message;
  };
}

const atlasSettings = defineType({
  name: "atlasSettings", type: "document", title: "地图与路线跟读",
  validation: rule => rule.custom(validateGalleryDocument),
  fieldsets: [
    { name: "atlas", title: "地图文字与地区", options: { collapsible: true } },
    { name: "trail", title: "麦理浩径第二段 · 路线跟读", options: { collapsible: true } },
  ],
  fields: [
    label("title", "地图标题", 36, "atlas"),
    label("photosLabel", "照片视图名称", 18, "atlas"),
    label("routesLabel", "路线视图名称", 18, "atlas"),
    defineField({
      name: "intro", title: "侧栏引导语", type: "text", fieldset: "atlas", rows: 2,
      validation: rule => rule.required().max(100).custom(value => !!value?.trim() || "请填写地图引导语。"),
    }),
    defineField({
      name: "showStats", title: "显示地图统计", type: "boolean", fieldset: "atlas", initialValue: true,
    }),
    defineField({
      name: "areas", title: "地区名称与顺序", type: "array", fieldset: "atlas",
      description: "拖动调整地区顺序，点击修改名称。此处不会改变照片坐标和地区范围。",
      options: { sortable: true, disableActions: ["add", "addBefore", "addAfter", "remove", "duplicate", "copy"] },
      validation: rule => rule.required().custom(fixedAtlasIds(atlasDefaults.areas, "请保留原有七个地区，每个地区只出现一次。")),
      of: [defineArrayMember({
        name: "atlasArea", title: "地区", type: "object",
        fields: [
          defineField({
            name: "id", title: "对应地区", type: "string", readOnly: true,
            options: { list: atlasDefaults.areas.map(area => ({ value: area.id, title: area.label })) },
          }),
          label("label", "显示名称", 24),
        ],
        preview: {
          select: { title: "label", id: "id" },
          prepare: ({ title, id }) => {
            const original = atlasDefaults.areas.find(area => area.id === id)?.label;
            return { title: title || original, subtitle: title !== original ? original : undefined };
          },
        },
      })],
    }),
    defineField({
      name: "showTrailCard", title: "显示路线跟读入口卡片", type: "boolean", fieldset: "trail", initialValue: true,
      description: "关闭仅隐藏入口卡片。要修改 GPX 轨迹、地图标注或路线是否公开，请前往「地图 → 地图路线」。",
    }),
    label("trailTitle", "跟读标题", 45, "trail"),
    defineField({
      name: "trailIntro", title: "跟读简介", type: "string", fieldset: "trail",
      description: "填写起终点或简短介绍，站点数量和爬升数据由路线自动生成。",
      validation: rule => rule.required().max(80).custom(value => !!value?.trim() || "请填写跟读简介。"),
    }),
    defineField({ name: "trailCover", title: "入口卡片封面", ...photo, fieldset: "trail" }),
    defineField({
      name: "stations", title: "六站跟读内容", type: "array", fieldset: "trail",
      description: "站点按路线顺序排列。各站可添加一张不同的配图，照片的实际拍摄位置不会改变。",
      options: { sortable: false, disableActions: ["add", "addBefore", "addAfter", "remove", "duplicate", "copy"] },
      validation: rule => rule.required().custom(fixedAtlasIds(atlasDefaults.stations, "请保留原有六个站点，每个站点只出现一次。")),
      of: [defineArrayMember({
        name: "atlasStation", title: "跟读站点", type: "object",
        fields: [
          defineField({
            name: "id", title: "对应站点", type: "string", readOnly: true,
            options: { list: atlasDefaults.stations.map(stop => ({ value: stop.id, title: stop.localTitle + " · " + stop.title })) },
          }),
          defineField({
            name: "note", title: "跟读文字", type: "text", rows: 4,
            validation: rule => rule.required().max(480).custom(value => !!value?.trim() || "请填写站点跟读文字。"),
          }),
          defineField({ name: "photo", title: "站点配图", ...photo }),
        ],
        preview: {
          select: { id: "id", subtitle: "note", media: "photo.image" },
          prepare: ({ id, subtitle, media }) => {
            const stop = atlasDefaults.stations.find(station => station.id === id);
            return { title: stop ? stop.localTitle + " · " + stop.title : "站点待检查", subtitle, media };
          },
        },
      })],
    }),
  ],
  preview: { select: { title: "title", subtitle: "trailTitle", media: "trailCover.image" } },
});

export const galleryFeatureDocuments = [
  { pane: "pages.exhibitions", type: exhibitionProgram },
  { pane: "pages.yearbook", type: yearbookSettings },
  { pane: "pages.archive-views", type: archiveSettings },
  { pane: "pages.light-clock", type: lightClockSettings },
  { pane: "map.settings", type: atlasSettings },
] as const;

export const galleryFeatureNames = new Set<string>(galleryFeatureDocuments.map(({ type }) => type.name));

// A document template runs only for a missing singleton. Existing drafts and
// published choices are never replaced when the photo catalogue changes.
export const galleryFeatureTemplates = galleryFeatureDocuments.map(({ type: { name, title } }) => ({
  id: name,
  title: title ?? name,
  schemaType: name,
  async value(_: unknown, context: InitialValueResolverContext) {
    const {initialGalleryFeature} = await import("../../src/lib/galleryFeatureDefaults");
    if (name !== "exhibitionProgram" && name !== "lightClockSettings" && name !== "atlasSettings") {
      return { _type: name, ...initialGalleryFeature(name) };
    }
    const client = context.getClient({ apiVersion: "2025-02-19" });
    const published = await client.fetch<FeaturePhoto[]>(
      `*[_type == "photo" && ${visiblePhoto} && defined(image.asset->sha1hash)] | order(_id) {
        "id": _id, "hash": image.asset->sha1hash
      }`, {}, { perspective: "published", useCdn: false },
    ).catch(() => undefined);
    return { _type: name, ...initialGalleryFeature(name, published) };
  },
}));
