import { photoConditionOptions, photoSubjectOptions } from "../photoTaxonomy.ts";

export const photoPageSize = 48;
export type PhotoOrder = "imported" | "captured" | "sortOrder" | "filename";
export type Orientation = "landscape" | "portrait" | "square";
export const orientationLabels = { landscape: "横拍", portrait: "竖拍", square: "方形" } as const;
type Filter = {
  search: string;
  album?: string;
  category?: string;
  orientation?: Orientation;
  subjects?: string[];
  conditions?: string[];
  places?: string[];
};
export type PhotoCursor = { _id: string; _createdAt: string; sortValue: number | string };

export const photoFilename = "coalesce(sourceFilename, image.asset->originalFilename)";
const width = "coalesce(image.asset->metadata.dimensions.width, dimensions.width)";
const height = "coalesce(image.asset->metadata.dimensions.height, dimensions.height)";
export const orientationFilters = {
  landscape: `(${height} > 0 && ${width} > ${height})`,
  portrait: `(${width} > 0 && ${height} > ${width})`,
  square: `(${width} > 0 && ${width} == ${height})`,
};
const sortExpressions = {
  imported: "_createdAt",
  captured: 'coalesce(date, "")',
  sortOrder: "coalesce(sortOrder, 9007199254740991)",
};
const searchText = `lower(array::join(array::compact([title, ${photoFilename}, album->title, category->title, date,
  spot, place->title, caption, altText, location] + coalesce(subjects, []) + coalesce(conditions, [])), " "))`;

export function photoCriteria(filter: Filter, order: PhotoOrder) {
  const tests = ['_type == "photo"'];
  const params: Record<string, string | string[] | number> = {};
  if (filter.album === "unassigned") tests.push("!defined(album->_id)");
  else if (filter.album) { tests.push("album._ref == $album"); params.album = filter.album; }
  if (filter.category) { tests.push("category._ref == $category"); params.category = filter.category; }
  if (filter.orientation) tests.push(orientationFilters[filter.orientation]);
  if (filter.places?.length) { tests.push("place->title in $places"); params.places = filter.places; }
  for (const field of ["subjects", "conditions"] as const) {
    if (!filter[field]?.length) continue;
    tests.push(`count(${field}[@ in $${field}]) > 0`);
    params[field] = filter[field];
  }
  const terms = filter.search.normalize("NFKC").trim().toLowerCase().split(/\s+/).filter(Boolean);
  terms.forEach((term, index) => {
    const key = `term${index}`;
    params[key] = term;
    // Match ASCII input against full-width and mixed-width camera names too.
    let text = searchText;
    const ascii = [...new Set(term)].filter(ch => ch >= "!" && ch <= "~");
    ascii.forEach((ch, i) => {
      const wide = key + "Wide" + i;
      const narrow = key + "Narrow" + i;
      params[wide] = String.fromCharCode(ch.charCodeAt(0) + 0xfee0);
      params[narrow] = ch;
      text = `array::join(string::split(${text}, $${wide}), $${narrow})`;
    });
    const alternatives = [`defined(string::split(${text}, $${key})[1])`];
    for (const [field, options] of [["subjects", photoSubjectOptions], ["conditions", photoConditionOptions]] as const) {
      const tags = options.filter(option => option.title.includes(term)).map(option => option.value);
      if (tags.length) {
        params[key + field] = tags;
        alternatives.push(`count(${field}[@ in $${key}${field}]) > 0`);
      }
    }
    for (const kind of Object.keys(orientationLabels) as Orientation[]) {
      if (orientationLabels[kind].includes(term)) alternatives.push(orientationFilters[kind]);
    }
    const ratio = /^(\d+):(\d+)$/.exec(term);
    if (ratio && Number(ratio[1]) > 0 && Number(ratio[2]) > 0) {
      params[key + "W"] = Number(ratio[1]); params[key + "H"] = Number(ratio[2]);
      alternatives.push(`(${width} > 0 && ${width} * $${key}H == ${height} * $${key}W)`);
    }
    tests.push(`(${alternatives.join(" || ")})`);
  });
  return { where: tests.join(" && "), params, order };
}
export type PhotoCriteria = ReturnType<typeof photoCriteria>;

export function photoPageQuery(criteria: PhotoCriteria, fields: string, cursor?: PhotoCursor) {
  const { where, order } = criteria;
  if (order === "filename") throw new Error("Use filenamePhotoPages for collated filename pagination.");
  const primary = sortExpressions[order];
  const desc = order === "captured" || order === "imported";
  const secondary = order === "imported" ? "" : "_createdAt desc, ";
  const tie = order === "imported" ? "_id > $afterId" : "(_createdAt < $afterCreated || (_createdAt == $afterCreated && _id > $afterId))";
  const after = cursor ? ` && (${primary} ${desc ? "<" : ">"} $afterValue || (${primary} == $afterValue && ${tie}))` : "";
  const rows = `*[${where}${after}] | order(${primary} ${desc ? "desc" : "asc"}, ${secondary}_id asc)[0...${photoPageSize}]
    {_id, _createdAt, "sortValue": ${primary}, ${fields}}`;
  return {
    query: cursor ? `{"rows": ${rows}}` : `{"rows": ${rows}, "total": count(*[${where}])}`,
    params: { ...criteria.params, ...(cursor && { afterId: cursor._id, afterValue: cursor.sortValue, afterCreated: cursor._createdAt }) },
  };
}

export const photoDeletionReferenceQuery = `*[
  _type in ["album", "pageContent", "homepageLayout", "photobalconyLayout", "siteSettings", "story", "mapRoute"]
  && references($ids)
][0]{_id, title}`;
export const libraryFields = `_rev, title, sourceFilename, "album": album->{_id, title}, subjects, conditions, altText, spot,
  "place": place->{_id, title}, aiClassification{status}, isHidden, "createdAt": _createdAt,
  "imageUrl": image.asset->url`;
export const libraryFacetsQuery = `{
  "albums": *[_type == "album" && isVisible != false] | order(sortOrder asc, title asc){_id, title},
  "photos": *[_type == "photo"]{
    "albumId": album->_id, "place": place->title, "assetSize": image.asset->metadata.dimensions, dimensions
  }{albumId, place, "w": coalesce(assetSize.width, dimensions.width), "h": coalesce(assetSize.height, dimensions.height)}
}{
  "albums": albums[]{_id, title, "count": count(^.photos[albumId == ^._id])},
  "places": array::unique(array::compact(photos[].place)),
  "total": count(photos), "unassigned": count(photos[!defined(albumId)]),
  "landscape": count(photos[h > 0 && w > h]),
  "portrait": count(photos[w > 0 && h > w]),
  "square": count(photos[w > 0 && w == h])
}`;
export const pickerFields = `_originalId, title, date, isHidden, "filename": coalesce(sourceFilename, image.asset->originalFilename),
  "imageUrl": image.asset->url, "categoryVisible": category->isVisible`;
export const pickerOptionsQuery = `{
  "albums": *[_type == "album" && defined(title) && count(*[_type == "photo" && album._ref == ^._id]) > 0] | order(title asc){_id, title},
  "categories": *[_type == "category" && defined(title) && count(*[_type == "photo" && category._ref == ^._id]) > 0] | order(title asc){_id, title}
}`;
