import { defineArrayMember, defineField, defineType } from "sanity";
import { orderRankField, orderRankOrdering } from "@sanity/orderable-document-list";
import { StoryPublicationInput, StoryPublicationPreview } from "../components/StoryPublicationInput";
import { photoReference, photoReferenceArray } from "./photoReference";

export const storyType = defineType({
  name: "story",
  title: "手记",
  type: "document",
  components: { preview: StoryPublicationPreview },
  fieldsets: [
    {
      name: "identity",
      title: "手记信息",
      options: { collapsible: true, collapsed: false },
    },
    {
      name: "cover",
      title: "封面与关联照片",
      options: { collapsible: true, collapsed: false },
    },
    {
      name: "body",
      title: "正文",
      options: { collapsible: true, collapsed: false },
    },
    {
      name: "safety",
      title: "显示设置",
      options: { collapsible: true, collapsed: true },
    },
    {
      name: "ai",
      title: "AI 生成信息",
      options: { collapsible: true, collapsed: true },
    },
  ],
  fields: [
    orderRankField({ type: "story", newItemPosition: "before" }),
    defineField({
      name: "title",
      title: "标题",
      type: "string",
      fieldset: "identity",
      description: "手记的主标题，同时用于生成 URL 标识。",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "slug",
      title: "URL 标识",
      type: "slug",
      fieldset: "identity",
      options: { source: "title", maxLength: 96 },
      description:
        "用于 /stories/<slug> 的网址。",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "publishedAt",
      title: "发布时间",
      type: "datetime",
      fieldset: "identity",
      description:
        "未来时间到达前，网站不会展示这篇手记。",
      initialValue: () => new Date().toISOString(),
    }),
    defineField({
      name: "isPinned",
      title: "置顶手记",
      type: "boolean",
      fieldset: "identity",
      initialValue: false,
      description: "在手记目录和全文中优先显示，普通手记按拖拽顺序排列。",
    }),
    defineField({
      name: "pinOrder",
      title: "置顶顺序",
      type: "number",
      fieldset: "identity",
      initialValue: 100,
      hidden: ({ parent }) => parent?.isPinned !== true,
      description: "数字越小越靠前，数字相同则按拖拽顺序排列。",
    }),
    defineField({
      name: "excerpt",
      title: "摘要",
      type: "text",
      rows: 3,
      fieldset: "identity",
      description: "在 /journal 卡片以及灯箱入口中显示的简短简介，建议控制在 140 字以内。",
    }),
    defineField({
      name: "coverPhoto",
      title: "封面照片",
      ...photoReference,
      fieldset: "cover",
      description:
        "封面必须公开且有可用的图片。默认跟随封面在公开页面上的使用情况显示。",
      validation: (Rule) => Rule.required().error("公开手记必须设置封面照片。"),
    }),
    defineField({
      name: "independent",
      title: "独立发布",
      type: "boolean",
      fieldset: "cover",
      initialValue: false,
      description: "开启后，封面无需被其他公开页面采用。隐藏设置、发布时间和封面的公开状态仍然有效。",
      components: { input: StoryPublicationInput },
    }),
    defineField({
      name: "relatedPhotos",
      title: "关联照片",
      ...photoReferenceArray,
      fieldset: "cover",
      description: "已公开的关联照片会在手记底部显示为照片详情链接。",
    }),
    defineField({
      name: "body",
      title: "正文",
      type: "array",
      fieldset: "body",
      of: [
        defineArrayMember({ type: "block" }),
        defineArrayMember({
          type: "image",
          options: { hotspot: true },
          fields: [
            defineField({
              name: "alt",
              title: "替代文本",
              type: "string",
              description: "图片内嵌于手记正文中时，建议填写以满足无障碍要求。",
            }),
          ],
        }),
      ],
      description: "富文本正文。行内图片直接在这里上传，不必另外建立照片文档。",
    }),
    defineField({
      name: "isHidden",
      title: "从网站隐藏",
      type: "boolean",
      fieldset: "safety",
      initialValue: false,
      description: "在不删除文档的前提下，让此手记从 /journal、站点地图以及所有交叉引用中隐藏。",
    }),
    defineField({ name: "aiGenerated", title: "AI 生成", type: "boolean", fieldset: "ai", readOnly: true }),
    defineField({ name: "aiModel", title: "AI 模型", type: "string", fieldset: "ai", readOnly: true }),
    defineField({ name: "aiPrompt", title: "生成提示词", type: "text", rows: 4, fieldset: "ai", readOnly: true }),
    defineField({ name: "sourcePhoto", title: "来源照片", type: "reference", to: [{ type: "photo" }], fieldset: "ai", readOnly: true }),
  ],
  orderings: [
    orderRankOrdering,
    {
      title: "最新优先",
      name: "publishedAtDesc",
      by: [
        { field: "isHidden", direction: "asc" },
        { field: "isPinned", direction: "desc" },
        { field: "pinOrder", direction: "asc" },
        { field: "publishedAt", direction: "desc" },
      ],
    },
    {
      title: "标题 A-Z",
      name: "titleAsc",
      by: [{ field: "title", direction: "asc" }],
    },
  ],
  preview: {
    select: {
      storyId: "_id",
      title: "title",
      excerpt: "excerpt",
      publishedAt: "publishedAt",
      pinned: "isPinned",
      pinOrder: "pinOrder",
      hidden: "isHidden",
      coverImage: "coverPhoto.image",
    },
    prepare({ storyId, title, excerpt, publishedAt, pinned, pinOrder, hidden, coverImage }) {
      const dateLabel = publishedAt ? new Date(publishedAt).toLocaleDateString("zh-CN") : "未设置日期";
      const status = hidden ? "设置为隐藏" : publishedAt && Date.parse(publishedAt) > Date.now() ? "预定发布" : null;
      const pinnedLabel = pinned ? `置顶 ${pinOrder ?? 100}` : null;
      const excerptLabel = excerpt ? `"${excerpt.slice(0, 60)}${excerpt.length > 60 ? "…" : ""}"` : null;

      return {
        title,
        storyId,
        subtitle: [pinnedLabel, status, dateLabel, excerptLabel].filter(Boolean).join(" / "),
        media: coverImage,
      };
    },
  },
});
