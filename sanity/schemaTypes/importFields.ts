import { defineField } from "sanity";

export const importFields = [
  defineField({
    name: "importBatch", type: "string", title: "导入批次", fieldset: "metadata",
    readOnly: true, hidden: ({ value }) => !value,
  }),
  defineField({
    name: "aiEnabled", type: "boolean", title: "允许 AI 处理照片", fieldset: "classification",
    initialValue: false,
    description: "开启后，生成任务可将缩略图、照片文字、拍摄参数和提示词发给配置的模型服务。关闭后不会再启动新任务。",
  }),
  defineField({
    name: "aiLocation", type: "string", title: "提供给 AI 的位置", fieldset: "classification",
    initialValue: "place", hidden: ({ document }) => document?.aiEnabled === false,
    options: { list: [
      { title: "不提供位置", value: "none" },
      { title: "仅地点标签", value: "place" },
      { title: "地点标签和具体拍摄点", value: "exact" },
    ], layout: "radio" },
    description: "仅公开精确位置时可提供具体拍摄点。不会发送 GPS 字段，请自行检查标题、说明和提示词中的地址。",
  }),
  defineField({
    name: "aiLocks", type: "object", title: "保护人工编辑", fieldset: "classification",
    description: "勾选后 AI 仍可给出建议，但不会自动修改相应字段。发布照片后生效。",
    options: { collapsible: true, collapsed: true },
    fields: [
      defineField({ name: "title", type: "boolean", title: "锁定照片名称" }),
      defineField({ name: "caption", type: "boolean", title: "锁定图片说明" }),
      defineField({ name: "altText", type: "boolean", title: "锁定替代文本" }),
      defineField({ name: "tags", type: "boolean", title: "锁定主体、主主体和时间天气标签" }),
    ],
  }),
];
