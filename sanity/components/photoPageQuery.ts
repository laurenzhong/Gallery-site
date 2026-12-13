import { photoConditionOptions, photoSubjectOptions } from "../photoTaxonomy.ts";

export const photoPageSize = 48;
export type PhotoOrder = "imported" | "updated" | "captured" | "sortOrder" | "filename";
export type Orientation = "landscape" | "portrait" | "square";
export const orientationLabels = { landscape: "横拍", portrait: "竖拍", square: "方形" } as const;
export type LibraryFilters = {
  ai?: string;
  batch?: string;
  pick?: string;
  visibility?: string;
  missing?: string;
  stars?: string;
  fromDate?: string;
  toDate?: string;
  minFocal?: string;
  maxFocal?: string;
  color?: string;
};
type Filter = LibraryFilters & {
  palette?: string[];
  focalLengths?: string[];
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
  updated: "_updatedAt",
  captured: 'coalesce(date, "")',
  sortOrder: "coalesce(sortOrder, 9007199254740991)",
};
const searchText = `lower(array::join(array::compact([title, ${photoFilename}, album->title, category->title, date,
  spot, place->title, caption, altText, location] + coalesce(subjects, []) + coalesce(conditions, [])), " "))`;

export function photoCriteria(filter: Filter, order: PhotoOrder) {
  const tests = ['_type == "photo"'];
  const params: Record<string, string | string[] | number> = {};
  if (filter.batch === "latest") {
    tests.push('defined(importBatch) && importBatch == (*[_type == "photo" && defined(importBatch)] | order(_createdAt desc, _id asc))[0].importBatch');
  } else if (filter.batch) { tests.push("importBatch == $batch"); params.batch = filter.batch; }
  if (filter.ai === "none") tests.push("!defined(aiClassification.status)");
  else if (filter.ai) { tests.push("aiClassification.status == $ai"); params.ai = filter.ai; }
  if (filter.pick === "none") tests.push("!defined(pickStatus)");
  else if (filter.pick) { tests.push("pickStatus == $pick"); params.pick = filter.pick; }
  if (filter.visibility === "hidden") tests.push("isHidden == true");
  if (filter.visibility === "public") tests.push("isHidden != true");
  if (filter.stars === "0") tests.push("!defined(rating)");
  else if (filter.stars && /^[1-5]$/.test(filter.stars)) {
    tests.push("rating >= $stars"); params.stars = Number(filter.stars);
  }
  if (filter.fromDate) { tests.push("date >= $fromDate"); params.fromDate = filter.fromDate; }
  if (filter.toDate) { tests.push("date <= $toDate"); params.toDate = filter.toDate; }
  if (filter.minFocal || filter.maxFocal) {
    // Legacy focal lengths are strings ("35 mm", "35.5mm"). Normalize the
    // distinct values in the facet response, then page actual matches in GROQ.
    tests.push("focalLength in $focalLengths");
    params.focalLengths = (filter.focalLengths ?? []).filter(raw => {
      const match = String(raw).trim().match(/^(\d+(?:\.\d+)?)\s*(?:mm|毫米)?$/i);
      return !!match && (!filter.minFocal || +match[1] >= +filter.minFocal) &&
        (!filter.maxFocal || +match[1] <= +filter.maxFocal);
    });
  }
  if (filter.color) {
    tests.push("image.asset->metadata.palette.dominant.background in $palette");
    params.palette = filter.palette ?? [];
  }
  const missingFields = {
    date: '!defined(date) || date == ""',
    camera: '!defined(camera) || camera == ""',
    place: '!defined(place._ref)',
    gps: '(!defined(geo.latitude) || !defined(geo.longitude)) && !defined(location)',
    alt: '!defined(altText) || altText == ""',
    tags: 'coalesce(count(subjects), 0) == 0',
    metadata: '!(defined(date) && defined(camera) && defined(focalLength) && defined(aperture) && defined(shutter) && defined(iso))',
  };
  if (filter.missing && Object.hasOwn(missingFields, filter.missing)) {
    tests.push(`(${missingFields[filter.missing as keyof typeof missingFields]})`);
  }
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
  const desc = order !== "sortOrder";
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

export const libraryFields = `_rev, title, sourceFilename, "album": album->{_id, title}, subjects, conditions, altText, spot,
  date, focalLength, camera, rating, pickStatus, importBatch, aiEnabled,
  "place": place->{_id, title}, aiClassification{status}, isHidden, "createdAt": _createdAt,
  "imageUrl": image.asset->url`;
export const libraryPaletteQuery = 'array::unique(array::compact(*[_type == "photo"]{"tone": image.asset->metadata.palette.dominant.background}.tone))';
export const libraryFacetsQuery = `{
  "albums": *[_type == "album" && isVisible != false] | order(sortOrder asc, title asc){_id, title},
  "photos": *[_type == "photo"]{
    "albumId": album->_id, "place": place->title, "assetSize": image.asset->metadata.dimensions, dimensions, focalLength
  }{albumId, place, focalLength, "w": coalesce(assetSize.width, dimensions.width), "h": coalesce(assetSize.height, dimensions.height)}
}{
  "albums": albums[]{_id, title, "count": count(^.photos[albumId == ^._id])},
  "places": array::unique(array::compact(photos[].place)),
  "focalLengths": array::unique(array::compact(photos[].focalLength)),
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
