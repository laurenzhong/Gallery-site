import type { useClient } from "sanity";

type Client = ReturnType<typeof useClient>;
type RouteStop = { _key: string; photos?: { _ref?: string }[] };

export async function appendRouteStopPhotos(client: Client, routeId: string, stopKey: string, photoIds: string[]) {
  const path = `stops[_key==${JSON.stringify(stopKey)}].photos`;
  const selected = [...new Set(photoIds)];
  for (let attempt = 0; attempt < 3; attempt++) {
    const route = await client.getDocument<{ stops?: RouteStop[] }>(routeId);
    const stop = route?.stops?.find(({ _key }) => _key === stopKey);
    if (!route || !stop) throw new Error("路线标注点已不存在，请刷新后重试。");
    const existing = new Set(stop.photos?.map(({ _ref }) => _ref));
    const additions = selected.filter((id) => !existing.has(id))
      .map((_ref) => ({ _key: crypto.randomUUID(), _type: "reference", _ref }));
    if (!additions.length) return 0;

    const patch = client.patch(routeId).ifRevisionId(route._rev);
    if (Array.isArray(stop.photos)) patch.append(path, additions);
    else patch.set({ [path]: additions });
    try {
      await patch.commit({ returnDocuments: false });
      return additions.length;
    } catch (error) {
      if (!error || typeof error !== "object" || !("statusCode" in error) || error.statusCode !== 409) throw error;
      // Read the latest revision before deciding which references are still missing.
    }
  }
  throw new Error("路线同时有其他修改，请重试关联照片。");
}

type AlbumBatch = { saved: string[]; failed: string[] };

export async function updateMapPhotoAlbums(
  client: Client,
  photoIds: string[],
  albumId: string,
  onBatch: (result: AlbumBatch) => void,
) {
  const batchSize = 4;
  for (let offset = 0; offset < photoIds.length; offset += batchSize) {
    const ids = photoIds.slice(offset, offset + batchSize);
    const results = await Promise.allSettled(ids.map(async (id) => {
      const patch = client.patch(id);
      if (albumId) patch.set({ album: { _type: "reference", _ref: albumId } });
      else patch.unset(["album"]);
      await patch.commit({ returnDocuments: false });
    }));
    const batch: AlbumBatch = { saved: [], failed: [] };
    results.forEach((result, index) => {
      if (result.status === "fulfilled") batch.saved.push(ids[index]);
      else batch.failed.push(ids[index]);
    });
    onBatch(batch);
  }
}
