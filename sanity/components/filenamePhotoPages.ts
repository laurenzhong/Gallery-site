import type { SanityClient } from "sanity";
import type { ClientPerspective } from "@sanity/client";
import { photoPageSize, photoFilename, type PhotoCriteria, type PhotoCursor } from "./photoPageQuery.ts";

const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const nameField = `coalesce(${photoFilename}, "￿")`;

// GROQ orders strings lexically. Fetch just the distinct names on explicit filename sort
// so that its 48-document pages follow the picker's Chinese and natural-number collation.
export function filenamePhotoPages<T extends PhotoCursor>(
  client: SanityClient, criteria: PhotoCriteria, fields: string, perspective: ClientPerspective,
) {
  let index: { groups: string[][]; ranks: Map<string, number>; total: number } | undefined;
  return async (cursor: PhotoCursor | undefined, signal: AbortSignal) => {
    const options = { perspective, signal };
    if (!cursor || !index) {
      const matches = `*[${criteria.where}]`;
      const { names, total } = await client.fetch<{ names: string[]; total: number }>(
        `{"names": array::unique(${matches}{"name": ${nameField}}.name), "total": count(${matches})}`,
        criteria.params, options,
      );
      signal.throwIfAborted();
      const groups: string[][] = [];
      const ranks = new Map<string, number>();
      for (const name of names.sort(collator.compare)) {
        const last = groups.at(-1);
        if (last && collator.compare(last[0], name) === 0) last.push(name);
        else groups.push([name]);
        ranks.set(name, groups.length - 1);
      }
      index = { groups, ranks, total };
    }
    const start = cursor ? index.ranks.get(String(cursor.sortValue)) : 0;
    if (start === undefined) throw new Error("文件名排序已变化，请重新打开选图器。");
    // The cursor's name can be exhausted. Include the next 48 groups so the
    // result can still fill a page even when every name occurs just once.
    const window = index.groups.slice(start, start + photoPageSize + (cursor ? 1 : 0));
    if (!window.length) return { rows: [] as T[], total: 0 };
    const names = Object.fromEntries(window.map((group, i) => [`names${i}`, group]));
    const rank = `select(${window.map((_, i) => `${nameField} in $names${i} => ${i}`).join(", ")}, ${window.length})`;
    const after = cursor ? ` && (!(${nameField} in $names0) || _createdAt < $afterCreated || (_createdAt == $afterCreated && _id > $afterId))` : "";
    const query = `*[${criteria.where} && ${nameField} in $window${after}]
      | order(${rank} asc, _createdAt desc, _id asc)[0...${photoPageSize}]
      {_id, _createdAt, "sortValue": ${nameField}, ${fields}}`;
    const rows = await client.fetch<T[]>(query, {
      ...criteria.params, ...names, window: window.flat(),
      ...(cursor && { afterId: cursor._id, afterCreated: cursor._createdAt }),
    }, options);
    return { rows, total: index.total };
  };
}
