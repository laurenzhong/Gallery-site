import type { useClient } from "sanity";
import type { newFolderAlbum } from "./folderAlbums";

type Client = ReturnType<typeof useClient>;
type NewAlbum = Awaited<ReturnType<typeof newFolderAlbum>>;
type Photo = {
  _id: string; _type: "photo"; slug: { _type: string; current: string };
  image: { asset: { _ref: string } }; album?: { _ref: string };
  liveVideo?: { _type: "file"; asset: { _type: "reference"; _ref: string } };
  studioImport?: { _type: "object"; itemId: string; assetId: string };
};
type StoredPhoto = { _id: string; itemId?: string; asset?: string; album?: string };
export type ReadyRecord = { index: number; photo: Photo; alternateSlug: string };
export type RecordResult = { index: number; status: "saved" | "skipped"; id: string; asset: string };

function suffixedSlug(name: string, suffix: string) {
  const stem = name.slice(0, Math.max(0, 95 - suffix.length)).replace(/-+$/, "");
  return stem ? `${stem}-${suffix}` : suffix;
}

async function albumSuffix(album: string) {
  // Keep album-scoped video IDs stable across clients and within Sanity's ID limit.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(album));
  return "-album-" + Array.from(new Uint8Array(digest, 0, 8), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function writeReadyRecords(client: Client, records: ReadyRecord[], folder: boolean, newAlbum?: NewAlbum) {
  const album = records[0].photo.album?._ref ?? "";
  const videoSuffix = folder && records.some(({ photo }) => photo.liveVideo) ? await albumSuffix(album) : "";
  const candidates = records.map(record => {
    const { photo } = record;
    // Re-encoding a cover can change its bytes without changing the Live Photo.
    const asset = photo.liveVideo?.asset._ref ?? photo.image.asset._ref;
    const useAssetId = !folder || !!photo.liveVideo;
    const key = photo.liveVideo ? asset + videoSuffix : asset;
    const contentKey = /^image-([a-f0-9]{40})-/.exec(key)?.[1] ?? key;
    return { ...record, asset, baseId: useAssetId ? `photo-import-${key}` : undefined,
      preferredSlug: useAssetId ? suffixedSlug(photo.slug.current, contentKey) : photo.slug.current,
      alternateSlug: useAssetId ? suffixedSlug(photo.slug.current, photo._id) : record.alternateSlug };
  });
  const assets = candidates.map(({ asset }) => asset);
  const check = await client.fetch<{ usedSlugs: string[]; stored: StoredPhoto[] }>(`{
    "usedSlugs": *[_type == "photo" && slug.current in $slugs].slug.current,
    "stored": *[_type == "photo" && (
      _id in $ids || studioImport.assetId in $importAssets ||
      ((image.asset._ref in $assets || liveVideo.asset._ref in $assets) && ($global || album._ref == $album))
    )]{_id, "itemId": studioImport.itemId, "asset": coalesce(liveVideo.asset._ref, image.asset._ref), "album": album._ref}
  }`, {
    slugs: candidates.flatMap(({ preferredSlug, alternateSlug }) => [preferredSlug, alternateSlug]),
    ids: candidates.flatMap(({ photo, baseId }) => baseId ? [photo._id, baseId] : [photo._id]),
    assets, album, global: !folder, importAssets: candidates.filter(({ baseId }) => baseId).map(({ asset }) => asset),
  }, { perspective: "published" });
  const usedSlugs = new Set(check.usedSlugs);
  const byId = new Map(check.stored.map((row) => [row._id, row]));
  const byItem = new Map(check.stored.filter((row) => row.itemId).map((row) => [row.itemId, row]));
  const byAsset = new Map(check.stored.filter((row) => !folder || row.album === album).map((row) => [row.asset, row._id]));
  const results: RecordResult[] = [];
  const photos: Photo[] = [];
  for (const { index, photo, asset, baseId, preferredSlug, alternateSlug } of candidates) {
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

    let id = baseId ?? photo._id;
    if (baseId) {
      // Editors can replace the original image or video while keeping its ID.
      for (let suffix = 2; byId.has(id); suffix++) id = `${baseId}-${suffix}`;
    }
    let slug = preferredSlug;
    if (usedSlugs.has(slug)) slug = usedSlugs.has(alternateSlug) ? `${alternateSlug}-${photo._id}` : alternateSlug;
    photos.push({
      ...photo, _id: id, slug: { ...photo.slug, current: slug },
      ...(baseId ? { studioImport: { _type: "object" as const, itemId: photo._id, assetId: asset } } : {}),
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
      if (photos.length !== 1) throw reason;
      const photo = photos[0];
      if (!photo.studioImport) throw reason;
      const stored = await client.getDocument<Photo>(photo._id);
      const storedAsset = stored?.liveVideo?.asset?._ref ?? stored?.image?.asset?._ref;
      if (!stored || storedAsset !== photo.studioImport.assetId || (folder && stored.album?._ref !== album)) throw reason;
      if (stored.studioImport?.itemId !== photo.studioImport.itemId) {
        for (const row of results) if (row.id === photo._id) row.status = "skipped";
      }
    }
  }
  return results;
}
