import type { useClient } from "sanity";

export type ImportAlbum = { _id: string; title: string; count: number; isVisible?: boolean };
export type FolderPlan = { source: string; title: string; mode: "auto" | "rename" | "merge"; albumId?: string };

const nameKey = (value: string) => value.trim().normalize("NFC").toLowerCase();
export async function loadAlbums(client: ReturnType<typeof useClient>) {
  const rows = await client.fetch<ImportAlbum[]>(`*[_type == "album" && defined(title) && !(_id in path("versions.**"))]
    | order(sortOrder asc, title asc) { _id, title, isVisible,
      "count": count(*[_type == "photo" && album._ref == ^._id && !(_id in path("drafts.**")) && !(_id in path("versions.**"))]) }`, {}, { perspective: "raw" });
  return rows.filter((row) => !row._id.startsWith("drafts.") || !rows.some((other) =>
    other._id === row._id.slice(7) && nameKey(other.title) === nameKey(row.title)));
}

export function matchingAlbums(albums: ImportAlbum[], title: string) {
  return albums.filter((album) => nameKey(album.title) === nameKey(title));
}

export function folderIssue(plan: FolderPlan, albums: ImportAlbum[]) {
  if (plan.mode === "merge") {
    if (albums.some((album) => album._id === plan.albumId && !album._id.startsWith("drafts.") && nameKey(album.title) === nameKey(plan.title))) return;
    return "目标相册发生了变化，请重新选择。";
  }
  if (!plan.title.trim()) return "请输入新相册名称。";
  if (matchingAlbums(albums, plan.title).length) {
    return plan.mode === "rename" ? "这个相册名已被使用，请换一个名称。" : "请选择归入已有相册，或换个名字新建。";
  }
}

export async function newFolderAlbum(title: string, albums: ImportAlbum[]) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(nameKey(title)));
  const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  // A previously created album may since have been renamed while retaining its ID.
  const base = `album-${key}`;
  let id = base;
  for (let suffix = 2; albums.some((album) => album._id === id || album._id === `drafts.${id}`); suffix++) id = `${base}-${suffix}`;
  return { _id: id, _type: "album", title: title.trim(), slug: { _type: "slug", current: id }, isVisible: true, sortOrder: 100 };
}
