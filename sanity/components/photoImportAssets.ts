import type { useClient } from "sanity";

export type ImportAsset = { _id: string; metadata?: { dimensions?: { width?: number; height?: number } } };
type IndexedAsset = ImportAsset & { sha1hash: string; size: number; albumPhotoId?: string };
type ImportIndex = { assets: IndexedAsset[]; videos?: IndexedAsset[]; lastSortOrder: number };

export async function readImportIndex(client: ReturnType<typeof useClient>, files: File[], folderAlbum: string, videos: File[] = []) {
  const sizes = [...new Set(files.map((file) => file.size))];
  const videoSizes = [...new Set(videos.map((file) => file.size))];
  return client.fetch<ImportIndex>(`{
    ${videoSizes.length ? `"videos": *[_type == "sanity.fileAsset" && size in $videoSizes && mimeType == "video/mp4" && defined(sha1hash)] {
      _id, sha1hash, size
    },` : ""}
    "assets": *[_type == "sanity.imageAsset" && size in $sizes && defined(sha1hash)] {
      _id, sha1hash, size, metadata { dimensions { width, height } },
      "albumPhotoId": select($album != "" => *[_type == "photo" && album._ref == $album &&
        !defined(liveVideo.asset._ref) && image.asset._ref == ^._id][0]._id)
    },
    "lastSortOrder": coalesce(*[_type == "photo"] | order(sortOrder desc)[0].sortOrder, 0)
  }`, { sizes, album: folderAlbum, ...(videoSizes.length ? { videoSizes } : {}) }, { perspective: "published" });
}

// Sanity identifies original assets by SHA-1. Only read the file when its size
// could match a stored asset or another file from this batch.
export function batchAssets(files: File[], existing: IndexedAsset[]) {
  const seenSizes = new Set<number>();
  const possibleMatches = new Set(existing.map((asset) => asset.size));
  for (const file of files) {
    if (seenSizes.has(file.size)) possibleMatches.add(file.size);
    seenSizes.add(file.size);
  }
  const originals = new Map(existing.map((asset) => [asset.sha1hash, asset]));
  const transfers = new Map<string, Promise<ImportAsset>>();
  return async (file: File, upload: () => Promise<ImportAsset>): Promise<ImportAsset> => {
    if (!possibleMatches.has(file.size) || !globalThis.crypto?.subtle) return upload();
    const digest = await crypto.subtle.digest("SHA-1", await file.arrayBuffer());
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const original = originals.get(hash);
    if (original?.size === file.size) return original;
    const active = transfers.get(hash);
    if (active) return active;
    const pending = upload().catch((error) => { transfers.delete(hash); throw error; });
    transfers.set(hash, pending);
    return pending;
  };
}
