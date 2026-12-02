import type { useClient } from "sanity";
import type { newFolderAlbum } from "./folderAlbums";

type Client = ReturnType<typeof useClient>;
type NewAlbum = Awaited<ReturnType<typeof newFolderAlbum>>;
type Photo = {
  _id: string; _type: "photo"; slug: { _type: string; current: string };
  image: { asset: { _ref: string } }; album?: { _ref: string };
};
export type ReadyRecord = { index: number; photo: Photo; alternateSlug: string };
export type RecordResult = { index: number; status: "saved" | "skipped"; id: string; asset: string };

export async function writeReadyRecords(client: Client, records: ReadyRecord[], checkAlbum: boolean, newAlbum?: NewAlbum) {
  const album = records[0].photo.album?._ref ?? "";
  const check = await client.fetch<{
    usedSlugs: string[]; usedAssets: string[]; saved: { _id: string; asset: string; album?: string }[];
  }>(`{
    "usedSlugs": *[_type == "photo" && slug.current in $slugs].slug.current,
    "usedAssets": *[_type == "photo" && album._ref == $album && image.asset._ref in $assets].image.asset._ref,
    "saved": *[_id in $ids]{_id, "asset": image.asset._ref, "album": album._ref}
  }`, {
    slugs: records.flatMap(({ photo, alternateSlug }) => [photo.slug.current, alternateSlug]),
    assets: checkAlbum && !newAlbum ? records.map(({ photo }) => photo.image.asset._ref) : [],
    ids: records.map(({ photo }) => photo._id), album,
  }, { perspective: "published" });
  const usedSlugs = new Set(check.usedSlugs);
  const usedAssets = new Set(check.usedAssets);
  const results: RecordResult[] = [];
  const photos: Photo[] = [];
  for (const { index, photo, alternateSlug } of records) {
    const asset = photo.image.asset._ref;
    // A previous commit can succeed even if its acknowledgement is lost.
    const saved = check.saved.find((row) => row._id === photo._id);
    if (saved && (saved.asset !== asset || (saved.album ?? "") !== album)) throw new Error("已有同 ID 的照片记录，请重新选择照片。");
    const duplicate = !saved && checkAlbum && usedAssets.has(asset);
    if (!saved && !duplicate) {
      let slug = photo.slug.current;
      if (usedSlugs.has(slug)) slug = usedSlugs.has(alternateSlug) ? `${alternateSlug}-${photo._id}` : alternateSlug;
      photos.push({ ...photo, slug: { ...photo.slug, current: slug } });
      usedSlugs.add(slug);
      usedAssets.add(asset);
    }
    results.push({ index, status: duplicate ? "skipped" : "saved", id: photo._id, asset });
  }
  if (photos.length) {
    let transaction = client.transaction();
    if (newAlbum) transaction = transaction.create(newAlbum);
    for (const photo of photos) transaction = transaction.create(photo);
    await transaction.commit();
  }
  return results;
}
