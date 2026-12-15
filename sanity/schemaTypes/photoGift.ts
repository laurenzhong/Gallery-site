import { defineArrayMember, defineField, type Path, type ValidationContext } from "sanity";
import { giftPhotoFilter, needsGiftNote, type GiftNoteItem } from "../../src/lib/giftNotePolicy";
import { GiftNoteInput, GiftPhotosInput } from "../components/LazyInputs";
import { photoReference } from "./photoReference";

export { giftPhotoFilter };

type GiftItem = GiftNoteItem & { enabled?: boolean };
type Gift = { enabled?: boolean; items?: GiftItem[] };

async function validateGift(value: Gift | undefined, context: ValidationContext) {
  if (!value?.enabled) return true;
  const entries = (value.items ?? []).flatMap((item, i) => item.enabled ? [{ item, id: item.photo?._ref, i }] : []);
  if (!entries.length) return "请启用至少一张赠送照片，或关闭照片赠礼。";
  const ids = entries.flatMap(({ id }) => id ? [id] : []);
  const client = context.getClient({ apiVersion: "2025-02-19" });
  const available = await client.fetch<string[]>(
    `*[_type == "photo" && _id in $ids && ${giftPhotoFilter}]._id`,
    { ids }, { perspective: "published", useCdn: false },
  );
  const seen = new Set<string>();
  const errors: { path: Path; message: string }[] = [];
  for (const { item, id, i } of entries) {
    const path = ["items", i, "photo"];
    if (!id || !available.includes(id)) {
      errors.push({ path, message: "请选择已发布、分类可见且有标题的公开 JPEG、PNG 或 WebP 照片。" });
    } else if (seen.has(id)) {
      errors.push({ path, message: "这张照片已在赠送清单中，请换一张或停用此项。" });
    } else {
      seen.add(id);
      if (needsGiftNote(item)) {
        errors.push({ path: ["items", i, "note"], message: "请等短笺生成后再发布，也可以手写或关闭自动生成。" });
      } else if (item.note && item.note === item.noteGenerated && item.notePhotoId !== id) {
        errors.push({ path: ["items", i, "note"], message: "这段短笺属于另一张照片，请清空或修改。" });
      }
    }
  }
  return errors.length ? errors : true;
}

export const photoGiftField = defineField({
  name: "photoGift",
  title: "照片赠礼",
  fieldset: "about",
  type: "object",
  options: { collapsible: true, collapsed: false },
  initialValue: { enabled: false },
  description: "启用和换图后，网站构建生成签名版才可赠送。关闭总开关或下架作品即可停止新请求。",
  validation: rule => rule.custom(validateGift),
  fields: [
    defineField({
      name: "enabled", type: "boolean", title: "启用照片赠礼", initialValue: false,
    }),
    defineField({
      name: "items", type: "array", title: "赠送照片",
      components: { input: GiftPhotosInput },
      description: "最多 12 张，只从启用的作品中随机寄送。清单与文字在公开数据集中可读，请勿填写邮箱、密钥或其他私人信息。",
      validation: rule => rule.max(12).error("赠送清单最多可放 12 张照片。"),
      of: [defineArrayMember({
        name: "giftPhoto", type: "object", title: "赠送作品",
        initialValue: { enabled: true, noteAuto: true },
        fields: [
          defineField({
            name: "photo", title: "照片", ...photoReference,
            options: { disableNew: true, filter: giftPhotoFilter },
            description: "邮件沿用作品标题和替代文字。请确认你有权赠送此照片。",
          }),
          defineField({ name: "enabled", type: "boolean", title: "启用这张作品", initialValue: true }),
          defineField({
            name: "note", type: "text", title: "作者短笺", rows: 3,
            components: { input: GiftNoteInput },
            description: "选图后由 AI 起草。请核对后发布，也可以自己写一两句。", validation: rule => rule.max(400),
          }),
          defineField({ name: "noteAuto", type: "boolean", title: "自动生成短笺", initialValue: true, hidden: true }),
          defineField({ name: "notePhotoId", type: "string", title: "短笺对应的照片", hidden: true }),
          defineField({ name: "noteGenerated", type: "text", title: "短笺原稿", hidden: true }),
          defineField({
            name: "question", type: "string", title: "给收信人的问题",
            description: "可选，邀请对方直接回信。", validation: rule => rule.max(140),
          }),
          defineField({
            name: "filename", type: "string", title: "附件文件名",
            description: "例如 Ethan-Blue-Sea-Sunset.jpg。留空时按图片编号自动命名。",
            validation: rule => rule.regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,59}\.jpg$/)
              .error("请用英文字母或数字开头，仅用字母、数字、连字符和下划线，最多 60 个字符，末尾加 .jpg。"),
          }),
        ],
        preview: {
          select: { title: "photo.title", media: "photo.image", enabled: "enabled", note: "note" },
          prepare: ({ title, media, enabled, note }) => ({
            title: title || "请选择照片", media,
            subtitle: [enabled ? "已启用" : "已停用", note].filter(Boolean).join(" · "),
          }),
        },
      })],
    }),
  ],
});
