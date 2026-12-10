import type { useClient } from "sanity";
import type { newFolderAlbum } from "./folderAlbums";

type Client = ReturnType<typeof useClient>;
type NewAlbum = Awaited<ReturnType<typeof newFolderAlbum>>;
type Photo = {
  _id: string; _type: "photo"; slug: { _type: string; current: string };
  image: { asset: { _ref: string } }; album?: { _ref: string };
  studioImport?: { _type: "object"; itemId: string; assetId: string };
};
type StoredPhoto = { _id: string; itemId?: string; asset?: string; album?: string };
export type ReadyRecord = { index: number; photo: Photo; alternateSlug: string };
export type RecordResult = { index: number; status: "saved" | "skipped"; id: string; asset: string };

function suffixedSlug(name: string, suffix: string) {
  const stem = name.slice(0, Math.max(0, 95 - suffix.length)).replace(/-+$/, "");
  return stem ? `${stem}-${suffix}` : suffix;
}

export async function writeReadyRecords(client: Client, records: ReadyRecord[], folder: boolean, newAlbum?: NewAlbum) {
  const album = records[0].photo.album?._ref ?? "";
  const assets = records.map(({ photo }) => photo.image.asset._ref);
  const candidates = records.map(record => {
    const { photo } = record;
    const assetId = photo.image.asset._ref;
    const contentKey = /^image-([a-f0-9]{40})-/.exec(assetId)?.[1] ?? assetId;
    return { ...record, preferredSlug: folder ? photo.slug.current : suffixedSlug(photo.slug.current, contentKey),
      alternateSlug: folder ? record.alternateSlug : suffixedSlug(photo.slug.current, photo._id) };
  });
  const check = await client.fetch<{ usedSlugs: string[]; stored: StoredPhoto[] }>(`{
    "usedSlugs": *[_type == "photo" && slug.current in $slugs].slug.current,
    "stored": *[_type == "photo" && (
      _id in $ids || studioImport.assetId in $looseAssets ||
      (image.asset._ref in $assets && ($global || album._ref == $album))
    )]{_id, "itemId": studioImport.itemId, "asset": image.asset._ref, "album": album._ref}
  }`, {
    slugs: candidates.flatMap(({ preferredSlug, alternateSlug }) => [preferredSlug, alternateSlug]),
    ids: records.map(({ photo }) => photo._id).concat(folder ? [] : assets.map((asset) => `photo-import-${asset}`)),
    assets, album, global: !folder, looseAssets: folder ? [] : assets,
  }, { perspective: "published" });
  const usedSlugs = new Set(check.usedSlugs);
  const byId = new Map(check.stored.map((row) => [row._id, row]));
  const byItem = new Map(check.stored.filter((row) => row.itemId).map((row) => [row.itemId, row]));
  const byAsset = new Map(check.stored.filter((row) => !folder || row.album === album).map((row) => [row.asset, row._id]));
  const results: RecordResult[] = [];
  const photos: Photo[] = [];
  for (const { index, photo, preferredSlug, alternateSlug } of candidates) {
    const asset = photo.image.asset._ref;
    const saved = byItem.get(photo._id) ?? byId.get(photo._id);
    if (saved) {
      if (saved.asset !== asset || (folder && (saved.album ?? "") !== album)) {
        throw new Error("已有同 ID 的照片记录，请重新选择照片。");
      }
      results.push({ index, status: "saved", id: saved._id, asset });
      continue;
    }
    const existingId = byAsset.get(asset);
    if (existingId) {
      results.push({ index, status: "skipped", id: existingId, asset });
      continue;
    }

    let id = photo._id;
    if (!folder) {
      // Sanity image asset IDs are content-addressed. Concurrent loose imports
      // therefore contend on the same document ID in the create transaction.
      const base = `photo-import-${asset}`;
      id = base;
      // An editor can replace a photo's image while keeping its document ID.
      for (let suffix = 2; byId.has(id); suffix++) id = `${base}-${suffix}`;
    }
    let slug = preferredSlug;
    if (usedSlugs.has(slug)) slug = usedSlugs.has(alternateSlug) ? `${alternateSlug}-${photo._id}` : alternateSlug;
    photos.push({
      ...photo, _id: id, slug: { ...photo.slug, current: slug },
      ...(!folder ? { studioImport: { _type: "object" as const, itemId: photo._id, assetId: asset } } : {}),
    });
    results.push({ index, status: "saved", id, asset });
    usedSlugs.add(slug);
    byAsset.set(asset, id);
  }
  if (photos.length) {
    let transaction = client.transaction();
    if (newAlbum) transaction = transaction.create(newAlbum);
    for (const photo of photos) transaction = transaction.create(photo);
    try {
      await transaction.commit();
    } catch (reason) {
      // The server can commit before the response is lost, or another tab
      // can win the create. Larger failed batches are retried individually.
      if (folder || photos.length !== 1) throw reason;
      const photo = photos[0];
      const stored = await client.getDocument<Photo>(photo._id);
      if (stored?.image?.asset?._ref !== photo.image.asset._ref) throw reason;
      if (stored.studioImport?.itemId !== photo.studioImport?.itemId) {
        for (const row of results) if (row.id === photo._id) row.status = "skipped";
      }
    }
  }
  return results;
}
