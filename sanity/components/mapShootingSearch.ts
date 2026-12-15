import type { SanityClient } from "sanity";
import { searchPhotoLimit, searchPhotos } from "../../src/lib/mapSearchIntent.mjs";
import { shootingReferences, type SearchPhoto, type PhotoPlace } from "./mapPhotoSearch";
import { parseMapSearch, type MapSearchShot, type MapSearchIntent } from "./mapSearchRequest";
import { matchesViewpoint, searchMapViewpoints } from "./mapViewpointLookup";
import type { PlaceResult } from "./mapPlaceSearch";

export type SelectionPhoto = SearchPhoto & { aiEnabled?: boolean };
type UsablePhoto = SelectionPhoto & { assetId: string };
export type Analysis = Awaited<ReturnType<typeof parseMapSearch>>;
type Shot = { photo: UsablePhoto; shot: MapSearchShot };
type Option = { place: PlaceResult | PhotoPlace; ids: string[]; reason: string };
export type ShootingResults = {
  shots: Shot[]; options: Option[]; landmarks: PlaceResult[]; problem?: string;
};

export function searchable(photos: readonly SelectionPhoto[]): UsablePhoto[] {
  return photos.filter((photo): photo is UsablePhoto => photo.aiEnabled !== false &&
    !photo.isHidden && photo.geo?.visibility !== "private" &&
    !!searchPhotos([{ photoId: photo._id, assetId: photo.assetId }]));
}

// A batch always has the same ordered input. Reuse successful vision analyses
// if the map times out or a subsequent batch fails.
export async function findShootingPoints(
  client: SanityClient, input: string, selected: readonly UsablePhoto[], gallery: readonly SearchPhoto[],
  signal: AbortSignal, cache: Map<number, Analysis>, progress: (message: string) => void,
): Promise<ShootingResults> {
  const assets = new Map(selected.map(photo => [photo.assetId, photo]));
  const unique = [...assets.values()];
  const observations = new Map<string, MapSearchShot>();
  let clues: Analysis | undefined;
  let problem = "";
  for (let offset = 0; offset < unique.length; offset += searchPhotoLimit) {
    signal.throwIfAborted();
    const group = unique.slice(offset, offset + searchPhotoLimit);
    progress("AI 正在看图，已识别 " + observations.size + " / " + unique.length + " 张…");
    let response = cache.get(offset);
    if (!response) {
      try {
        response = await parseMapSearch(client, input, signal, group.map(({ _id, assetId }) => ({ _id, assetId })));
        signal.throwIfAborted();
        if (!response.shots?.length) throw Error();
        cache.set(offset, response);
      } catch {
        signal.throwIfAborted();
        problem = "部分照片未能识别，请核对照片和 AI 设置后重试。";
        break;
      }
    }
    if (!clues?.place) clues = response;
    for (const shot of response.shots ?? []) {
      const photo = group[shot.index];
      if (photo) observations.set(photo.assetId, shot);
    }
  }
  const shots = selected.flatMap(photo => {
    const shot = observations.get(photo.assetId);
    return shot ? [{ photo, shot }] : [];
  });
  if (!shots.length) problem = "未能识别所选照片，请核对照片和 AI 设置后重试。";
  const intent: MapSearchIntent = clues ?? { place: "", aliases: [], keywords: [], date: "", recent: false };
  const place = intent.place;
  if (!place) return { shots, options: [], landmarks: [], problem: problem || "没有识别到明确地标，请补充公共地名。" };
  const names = shots.flatMap(({ shot }) => shot.match !== "unlikely" ? shot.viewpoints : []);
  progress("正在核对「" + place + "」周边的拍摄点…");
  const { landmarks, viewpoints } = await searchMapViewpoints(place, [...new Set(names)], signal);
  signal.throwIfAborted();
  const times = new Map(clues?.captureTimes?.map(row => [row.assetId, row.capturedAt]));
  const timed = (photo: SearchPhoto) => {
    const time = photo.assetId && times.get(photo.assetId);
    return time && !photo.assetDate && !photo.capturedLocal ? { ...photo, assetDate: time } : photo;
  };
  const photos = gallery.map(timed);
  const options = new Map<string, Option>();
  function add(photo: SearchPhoto, candidate: Option["place"], reason: string) {
    const key = candidate.point.join("/");
    const prior = options.get(key);
    if (!prior) {
      options.set(key, { place: { ...candidate, estimated: true }, reason, ids: [photo._id] });
    } else if (!prior.ids.includes(photo._id)) {
      prior.ids.push(photo._id);
      if (prior.reason !== reason) prior.reason = "地标附近的参考机位";
      if ("photoId" in prior.place) prior.place.detail = "参考同一位置的已定位照片";
    }
  }
  for (const { photo, shot } of shots) {
    if (shot.match === "unlikely") continue;
    const nearby = shootingReferences(photos, timed(photo), shot, { ...intent, place }, landmarks);
    for (const ref of nearby) add(photo, ref, "图库参考");
    const hits = viewpoints.filter(view => matchesViewpoint(view, shot.viewpoints));
    for (const view of hits) add(photo, view, "画面与地图匹配");
    if (!hits.length && shot.match === "likely") {
      for (const view of viewpoints) {
        if (view.viewpointOfLandmark) add(photo, view, "地标附近的观景点");
      }
    }
  }
  return { shots, landmarks, problem, options: [...options.values()].sort((a, b) => b.ids.length - a.ids.length) };
}
