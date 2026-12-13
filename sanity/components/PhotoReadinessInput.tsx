import { Card, Stack, Text } from "@sanity/ui";
import { useFormValue } from "sanity";

type PhotoForm = {
  title?: string;
  slug?: { current?: string };
  image?: { asset?: { _ref?: string } };
  sourceFilename?: string;
  altText?: string;
  category?: { _ref?: string };
  subjects?: string[];
  sortOrder?: number;
  isHidden?: boolean;
  geo?: { visibility?: string; latitude?: number; longitude?: number };
};

// Form state includes unsaved edits. Reference and publication rules live in
// PhotoUsageInput so this summary cannot contradict or refetch the page list.
export function PhotoReadinessInput() {
  const photo = (useFormValue([]) || {}) as PhotoForm;
  const required = [
    !photo.title?.trim() && "名称",
    !photo.image?.asset?._ref && "图片资源",
    !photo.slug?.current && "URL 标识",
    !photo.sourceFilename && "原始文件名",
  ].filter(Boolean);
  const check = [
    photo.sortOrder == null && "未设置排序",
    !photo.altText?.trim() && "未填写替代文本",
    !photo.subjects?.length && !photo.category?._ref && "未设置主体标签",
    photo.isHidden && "已设置隐藏",
    !photo.isHidden &&
      photo.geo?.latitude != null &&
      photo.geo?.longitude != null &&
      (photo.geo.visibility || "exact") === "exact" &&
      "地图将展示精确位置",
  ].filter(Boolean);
  return (
    <Card
      border
      padding={3}
      radius={2}
      tone={required.length ? "critical" : check.length ? "caution" : "positive"}
    >
      <Stack space={3}>
        <Text size={1} weight="semibold">
          {required.length ? "请补全必填信息" : "基础信息已填写"}
        </Text>
        {required.length > 0 && <Text size={1}>缺少{required.join("、")}</Text>}
        {check.length > 0 && <Text size={1}>{check.join(" · ")}</Text>}
        <Text size={1} muted>
          以当前编辑内容为准。下方列出已发布页面的使用情况及文档引用。
        </Text>
      </Stack>
    </Card>
  );
}
