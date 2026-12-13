import { defineArrayMember, defineField, defineType } from "sanity";
import { GpxFileInput } from "../components/GpxFileInput";
import { CollapsedTrackPointsInput, MapRoutePhotosInput, MapRouteSlugInput, MapRouteStatsInput, MapRouteStopIndexInput, MapRouteStopsInput } from "../components/LazyMapRouteInputs";
import { MapRouteTitleInput } from "../components/MapRouteTitleInput";
import { mapRouteSlugOptions } from "../mapRouteSlugOptions";

export const mapRouteOrdering = [
  { field: "sortOrder", direction: "asc" as const },
  { field: "_updatedAt", direction: "desc" as const },
];

const coordinateFields = [
  defineField({ name: "latitude", title: "纬度", type: "number", validation: (Rule) => Rule.required().min(-90).max(90) }),
  defineField({ name: "longitude", title: "经度", type: "number", validation: (Rule) => Rule.required().min(-180).max(180) }),
];

export const mapRouteType = defineType({
  name: "mapRoute",
  title: "地图路线",
  type: "document",
  fields: [
    defineField({
      name: "title",
      title: "路线名称",
      type: "string",
      description: "上传 GPX 后默认采用文件名，可手动修改。",
      components: { input: MapRouteTitleInput },
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "slug",
      title: "URL 标识",
      type: "slug",
      description: "上传 GPX 后根据路线名称自动生成，可手动修改。",
      options: mapRouteSlugOptions,
      components: { input: MapRouteSlugInput },
      validation: (Rule) => Rule.required(),
    }),
    defineField({ name: "sourceRouteId", title: "原有路线 ID", type: "string", readOnly: true, hidden: true }),
    defineField({ name: "subtitle", title: "路线简介", type: "text", rows: 3 }),
    defineField({ name: "sourceLabel", title: "来源说明", type: "string", description: "例如：个人 GPX · 2026-11-06。" }),
    defineField({ name: "color", title: "路线颜色", type: "string", description: "可选，例如 #a1493e。留空时由地图自动分配。" }),
    defineField({ name: "photoSelection", title: "路线照片来源", type: "string", options: { list: [{ title: "按 EXIF GPS 自动匹配", value: "gps" }, { title: "按标注点手动关联", value: "manual" }], layout: "radio" }, initialValue: "manual", description: "GPS 模式只显示带 GPS 坐标且靠近路线点的照片，不会把未定位的参考图放到路线点。" }),
    defineField({ name: "isVisible", title: "显示在地图上", type: "boolean", initialValue: true }),
    defineField({
      name: "sortOrder", title: "地图路线排序", type: "number",
      description: "可填 0 至 9999 的整数，数值越小越靠前。留空的路线仍按最近更新排序。调整顺序不影响原有分享链接。",
      validation: rule => rule.integer().min(0).max(9999),
    }),
    defineField({
      name: "stats",
      title: "路线统计",
      type: "object",
      fields: [
        defineField({ name: "distance", title: "距离（km）", type: "string" }),
        defineField({ name: "duration", title: "用时", type: "string" }),
        defineField({ name: "ascent", title: "累计爬升（m）", type: "string" }),
      ],
      components: { input: MapRouteStatsInput },
    }),
    defineField({
      name: "trackFile",
      title: "GPX 文件",
      type: "file",
      options: { accept: ".gpx,application/gpx+xml,application/xml,text/xml", storeOriginalFilename: true },
      components: { input: GpxFileInput },
      description: "上传徒步设备导出的 GPX，地图会自动读取其中的轨迹点。",
    }),
    defineField({
      name: "trackPoints",
      title: "手动轨迹点（可选）",
      type: "array",
      of: [defineArrayMember({ type: "object", fields: [...coordinateFields, defineField({ name: "elevationM", title: "海拔（m）", type: "number" })] })],
      components: { input: CollapsedTrackPointsInput },
      description: "没有 GPX 时可少量手动填写；同时上传 GPX 时优先使用 GPX。",
    }),
    defineField({
      name: "stops",
      title: "地图标注点",
      type: "array",
      components: { input: MapRouteStopsInput },
      of: [
        defineArrayMember({
          type: "object",
          fields: [
            defineField({ name: "title", title: "标注名称", type: "string", validation: (Rule) => Rule.required() }),
            defineField({ name: "localTitle", title: "中文名称", type: "string" }),
            defineField({ name: "coordinate", title: "坐标（可选）", type: "object", fields: coordinateFields.map((field) => ({ ...field, validation: undefined })), description: "经纬度用于精确定位。替换 GPX 时，系统会保留这里的坐标，并按新轨迹重新匹配。" }),
            defineField({ name: "trackIndex", title: "轨迹点索引", type: "number", components: { input: MapRouteStopIndexInput }, validation: (Rule) => Rule.integer().min(0), description: "沿当前 GPX 路线从 0 开始计数。在轨迹加载后更改此值，会同时更新坐标。" }),
            defineField({ name: "distanceKm", title: "距起点（km）", type: "number" }),
            defineField({ name: "time", title: "时间", type: "string" }),
            defineField({ name: "elevationM", title: "海拔（m）", type: "number" }),
            defineField({ name: "note", title: "标注说明", type: "text", rows: 3 }),
            defineField({ name: "photos", title: "关联照片", type: "array", of: [defineArrayMember({ type: "reference", to: [{ type: "photo" }], options: { disableNew: true } })], options: { layout: "grid" }, components: { input: MapRoutePhotosInput }, description: "这些照片会定位到当前标注点，并以缩略图显示。" }),
          ],
          preview: {
            select: { title: "title", localTitle: "localTitle", photos: "photos", media: "photos.0.image" },
            prepare: ({ title, localTitle, photos, media }) => ({ title: localTitle ? `${title} / ${localTitle}` : title, subtitle: `${photos?.length ?? 0} 张照片`, media }),
          },
        }),
      ],
    }),
  ],
  orderings: [
    { title: "地图路线顺序", name: "routeOrder", by: mapRouteOrdering },
    { title: "最近更新", name: "updatedDesc", by: [{ field: "_updatedAt", direction: "desc" }] },
    { title: "名称", name: "titleAsc", by: [{ field: "title", direction: "asc" }] },
  ],
  preview: {
    select: { title: "title", visible: "isVisible", stops: "stops", trackPoints: "trackPoints", stats: "stats", media: "trackFile" },
    prepare: ({ title, visible, stops, trackPoints, stats, media }) => ({ title, subtitle: `${visible === false ? "已隐藏" : "地图显示"} · ${trackPoints?.length ?? 0} 个轨迹点 · ${stats?.distance ?? "—"} km · ${stats?.ascent ?? "—"} m 爬升 · ${stops?.length ?? 0} 个标注点`, media }),
  },
});
