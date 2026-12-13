const sourceLabels = {
  album: "相册封面",
  category: "分类封面",
  pageContent: "页面",
  exhibitionProgram: "展览馆与首页推荐",
  yearbookSettings: "摄影年鉴",
  lightClockSettings: "光影时钟",
  atlasSettings: "地图与路线跟读",
  pageLayout: "旧版页面布局",
  homepageLayout: "旧版首页布局",
  photobalconyLayout: "旧版影像阳台布局",
  siteSettings: "网站设置",
  story: "手记",
  mapRoute: "地图路线",
};

const sourceTypes = `_type in ${JSON.stringify(Object.keys(sourceLabels))}`;

export type PhotoReferenceSource = {
  _id: string;
  _type: keyof typeof sourceLabels;
  title?: string;
};

export function referenceSourceLabel(source: PhotoReferenceSource) {
  const kind = sourceLabels[source._type];
  return source.title ? `${kind}「${source.title}」` : kind;
}

export const hiddenReferencedPhotoFilter = `_type == "photo" && isHidden == true &&
  count(*[${sourceTypes} && references(^._id)]) > 0`;

export const photoReferenceSourcesQuery = `*[${sourceTypes} && references($ids)]
  | order(_type asc, _id asc){_id, _type, "title": coalesce(title, siteTitle)}`;

// Reuse the same source types as deletion. Return both published and draft
// dependencies for each individual photo so "skip referenced" is unambiguous.
export const visibilityReviewQuery = `*[_type == "photo" && _id in $ids]{
  _id, _rev, title, isHidden, "sources": *[${sourceTypes} && (references(^._id) || references("drafts." + ^._id))]{
    _id, _type, "title": coalesce(title, siteTitle)
  }
}`;
