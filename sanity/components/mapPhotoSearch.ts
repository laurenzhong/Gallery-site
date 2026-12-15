import { normalizeCaptureTime } from "../../src/lib/photoMetadata.mjs";
import { photoConditionLabel, photoSubjectLabel } from "../photoTaxonomy.ts";
import { parseLocation, reusablePoint, validCoordinate, type Coordinate, type PositionedPhoto } from "./photoMapPosition.ts";
import type { MapSearchIntent } from "./mapSearchRequest";

export type SearchPhoto = PositionedPhoto & {
  title?: string; sourceFilename?: string; imageUrl?: string; album?: { _id?: string; title?: string };
  placeTitle?: string; spot?: string; date?: string; capturedLocal?: string; assetDate?: string;
  subjects?: string[]; conditions?: string[]; altText?: string; caption?: string; assetId?: string;
};
export type PhotoPlace = { title: string; detail: string; point: Coordinate; imageUrl?: string; photoId: string; estimated?: boolean };
type Place = { title: string; point: Coordinate };

// The intent also carries aliases. Fold common differences in the gallery's
// Chinese captions and punctuation without removing word boundaries in English.
const traditional: Record<string, string> = {
  貢:"贡", 麥:"麦", 徑:"径", 區:"区", 門:"门", 風:"风", 臺:"台", 灣:"湾", 邊:"边", 階:"阶",
  島:"岛", 後:"后", 東:"东", 廣:"广", 龍:"龙", 長:"长", 橋:"桥", 燈:"灯", 頭:"头", 碼:"码",
  濱:"滨", 灘:"滩", 雲:"云", 霧:"雾", 陽:"阳", 陰:"阴", 樓:"楼", 樹:"树", 鎮:"镇", 裏:"里",
  維:"维", 亞:"亚", 頂:"顶", 嶼:"屿", 澗:"涧", 葉:"叶", 園:"园", 連:"连", 遠:"远", 鐵:"铁",
  狀:"状", 節:"节", 蝕:"蚀", 巖:"岩", 斷:"断", 懸:"悬",
};
const fold = (text = "") => Array.from((text || "").normalize("NFKC").toLowerCase(), c => traditional[c] ?? c)
  .join("").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const contains = (text: string, token: string) => /[a-z]/.test(token)
  ? (" " + text + " ").includes(" " + token + " ") : text.includes(token);
const tags = new Map(Object.entries({ ...photoSubjectLabel, ...photoConditionLabel }));
const broad = new Set<string>(tags.values());
const synonyms = [
  ["海洋", "海边", "海岸", "海滨", "海面", "海滩", "海岬", "海浪", "沙滩"],
  ["石阶", "石梯", "台阶", "阶梯"], ["日落", "夕阳", "晚霞"], ["日出", "朝阳", "朝霞"],
  ["夜晚", "夜景", "夜色"], ["人物", "行人", "人像"], ["山体", "山峰", "群山"],
];
function terms(values: string[]) {
  const groups = new Map<string, string[]>();
  for (const value of values) {
    const key = fold(value);
    const word = tags.get(key) ?? (key === "海" ? "海洋" : key === "山" ? "山体" : key);
    if (!word || /^(照片|地方|附近|上次|最近|这里|那里|拍摄|画面|旅行|图片)$/.test(word) ||
        (word.length < 2 && !/^[雾雨雪花桥湖]$/.test(word))) continue;
    const group = synonyms.find(items => items.includes(word)) ?? [word];
    groups.set(group[0], group);
  }
  return [...groups.values()];
}

function capture(photo: SearchPhoto) {
  const stamp = normalizeCaptureTime(photo.capturedLocal) ?? normalizeCaptureTime(photo.assetDate);
  if (stamp) return stamp;
  return photo.date && normalizeCaptureTime(photo.date + "T00:00:00") ? photo.date : "";
}

function km(a: Coordinate, b: Coordinate) {
  const rad = Math.PI / 180;
  const h = Math.sin((a[0] - b[0]) * rad / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((a[1] - b[1]) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function entry(photo: SearchPhoto, names: string[]) {
  const date = capture(photo);
  const text = [photo.spot, photo.placeTitle, !parseLocation(photo.location) ? photo.location : "",
    photo.album?.title, photo.title, photo.caption, photo.altText, photo.sourceFilename,
    ...[...photo.subjects ?? [], ...photo.conditions ?? []].map(key => tags.get(key) ?? key)].map(value => fold(value));
  const area = text.findIndex(field => names.some(name => contains(field, name)));
  return {
    photo, text, area, date, point: reusablePoint(photo),
    day: Date.parse(date.slice(0, 10)), time: date.length > 10 ? Date.parse(date + "Z") : NaN,
  };
}
type Row = ReturnType<typeof entry>;
const sameAlbum = (a: SearchPhoto, b?: SearchPhoto) => !!a.album?._id && a.album._id === b?.album?._id;

// Borrow a real observation, never an average. Check all contemporaneous
// observations for conflicting stops before considering album or text matches.
function nearby(target: Row, anchors: Row[]) {
  const peers = anchors.filter(row => row.photo._id !== target.photo._id &&
    (!target.photo.assetId || row.photo.assetId !== target.photo.assetId) &&
    Math.abs(row.day - target.day) <= 86_400_000).map(row => ({
      row, minutes: Math.abs(target.time - row.time) / 60_000, album: sameAlbum(target.photo, row.photo),
      legacy: !row.photo.geo?.source,
    }));
  const close = peers.filter(p => p.minutes <= 45);
  const sameDay = peers.filter(p => p.row.day === target.day);
  const bracket = !close.length && !sameDay.length && peers.some(p => p.row.day < target.day) && peers.some(p => p.row.day > target.day);
  const rows = close.length ? close : bracket ? peers : sameDay;
  rows.sort((a, b) => Number(a.legacy) - Number(b.legacy) ||
    (close.length ? a.minutes - b.minutes : Number(b.album) - Number(a.album)));
  const best = rows[0];
  if (!best || rows.some(p => km(best.row.point!, p.row.point!) > 2)) return;
  if (!close.length && !bracket && Number.isFinite(best.minutes)) return;
  if (!close.length && !best.album && !(best.row.area >= 0 && target.area >= 0) && rows.length < 2) return;
  const other = fold(best.row.photo.placeTitle);
  const here = fold(target.photo.placeTitle);
  if (other && here && !other.includes(here) && !here.includes(other) && (target.area < 0 || best.row.area < 0)) return;
  const clue = close.length ? best.minutes < 1 ? "相隔不足一分钟" : "相隔约 " + Math.round(best.minutes) + " 分钟"
    : bracket ? "前后两天" : best.album ? "同日同相册" : "同日";
  return { row: best.row, clue: "参考" + clue + "的已定位照片" };
}

export function rankMapPhotos(
  photos: readonly SearchPhoto[], intent: MapSearchIntent, selected?: SearchPhoto, places: readonly Place[] = [],
): PhotoPlace[] {
  const names = intent.place ? [...new Set([intent.place, ...intent.aliases].map(fold).filter(word => word.length >= 2))] : [];
  const keywords = terms(intent.keywords).filter(group => !group.some(word => names.includes(word)));
  const specific = keywords.some(group => !broad.has(group[0]));
  if ((intent.place && !names.length) || (!names.length && !keywords.length && !intent.date && !intent.recent)) return [];
  if (intent.date && !/^\d{4}(?:-\d\d(?:-\d\d)?)?$/.test(intent.date)) return [];
  const centers = places.flatMap(place => {
    const title = fold(place.title);
    if (!validCoordinate(...place.point) || !names.some(name => contains(title, name))) return [];
    // A bilingual label such as 西貢區 Sai Kung District still names the area.
    const local = title.replace(/^(\p{Script=Han}+) [a-z ]+$/u, "$1");
    const exact = names.includes(local) || names.includes(local.replace(/(?:区|市|镇| district)$/, ""));
    return [{ ...place, exact }];
  });
  const ambiguous = centers.some(place => km(place.point, centers[0].point) > 40);
  const rows = photos.filter(photo => !photo.isHidden && photo.geo?.visibility !== "private" &&
    !/^(drafts|versions)\./.test(photo._id))
    .map(photo => entry(photo, names));
  const anchors = rows.filter(row => row.point && row.date && row.photo.geo?.source !== "estimated" && row.photo.geo?.visibility !== "approximate" &&
    (row.photo.geo?.source === "manual" || row.photo.geo?.source === "exif" || parseLocation(row.photo.location)));
  const results: { place: PhotoPlace; score: number; hits: number; date: string }[] = [];
  const focus = selected && !selected.isHidden && selected.geo?.visibility !== "private" ? selected : undefined;
  const focusDay = focus && capture(focus).slice(0, 10);
  for (const row of rows) {
    const { photo, date, text } = row;
    if (!date.startsWith(intent.date) || (intent.recent && !date && !keywords.length && !names.length)) continue;
    const matched = keywords.flatMap(group => {
      const word = group.find(term => text.some(field => contains(field, term)));
      return word ? [{ word, broad: broad.has(group[0]) }] : [];
    });
    if (matched.length < Math.ceil(keywords.length / 2) || (specific && matched.every(hit => hit.broad))) continue;
    const hits = matched.map(hit => hit.word);
    const borrowed = !row.point && hits.length && date ? nearby(row, anchors) : undefined;
    const source = borrowed?.row ?? row;
    if (!source.point) continue;
    const approximate = photo.geo?.visibility === "approximate";
    const estimated = photo.geo?.source === "estimated" || !!borrowed || approximate;
    const point: Coordinate = approximate ? [Number(source.point[0].toFixed(2)), Number(source.point[1].toFixed(2))] : source.point;
    const area = row.area < 0 ? source.area : row.area;
    const nearest = centers.map(place => ({ ...place, distance: km(point, place.point) }))
      .sort((a, b) => a.distance - b.distance)[0];
    // A nearby landmark can substantiate a scene match, never create one.
    const radius = !nearest?.exact ? 2 : hits.length >= 2 ? 15 : ambiguous ? 4 : 8;
    if (names.length && area < 0 && (!hits.length || !nearest || nearest.distance > radius)) continue;
    if (nearest?.exact && nearest.distance > 60) continue;
    const label = borrowed ? borrowed.clue + (approximate ? "的近似区域" : "") :
      approximate ? "近似区域" : estimated ? "估算位置，需核对" :
      photo.geo?.source === "exif" ? "照片 GPS" : photo.geo?.source === "manual" ? "手动定位" : "已有位置";
    const region = nearest && nearest.distance <= radius && (area < 0 || ambiguous)
      ? "距" + nearest.title + (nearest.distance < 1 ? "不足 1 公里" : "约 " + Math.round(nearest.distance) + " 公里")
      : area === 3 ? "相册「" + (row.area === 3 ? photo : source.photo).album?.title + "」" : intent.place;
    const detail = [date.slice(0, 10), region, hits.slice(0, 3).join("、"), label].filter(Boolean).join(" · ");
    const score = (borrowed ? 0 : estimated ? 1 : photo.geo?.source ? 6 : 3) +
      (area < 0 ? 0 : area < 3 ? 4 : 2) + (focusDay && date.slice(0, 10) === focusDay ? 2 : 0) +
      (sameAlbum(photo, focus) ? 1 : 0);
    results.push({ score, date, hits: hits.length, place: {
      title: photo.title || photo.spot || photo.placeTitle || photo.sourceFilename || "未命名照片",
      detail, point, photoId: photo._id, imageUrl: photo.imageUrl, ...(estimated && { estimated }),
    } });
  }
  results.sort((a, b) => b.hits - a.hits || (intent.recent ? b.date.localeCompare(a.date) : 0) ||
    b.score - a.score || b.date.localeCompare(a.date) || a.place.photoId.localeCompare(b.place.photoId));
  const seen = new Set<string>();
  return results.flatMap(({ place }) => {
    const key = place.point.map(value => value.toFixed(4)).join(",");
    if (seen.has(key)) return [];
    seen.add(key);
    return [place];
  }).slice(0, 6);
}

// A landmark is what the camera looked at. Only another photograph can supply
// a camera position here, and even then it is just a candidate for review.
export function shootingReferences(
  photos: readonly SearchPhoto[], selected: SearchPhoto,
  shot: { keywords: string[]; match: "likely" | "uncertain" | "unlikely" },
  intent: MapSearchIntent, landmarks: readonly Place[],
): PhotoPlace[] {
  if ((shot.match !== "likely" && shot.match !== "uncertain") || !intent.place) return [];
  const names = [intent.place, ...intent.aliases].map(fold).filter(name => name.length >= 2);
  const centers = landmarks.filter(place => {
    const title = fold(place.title);
    const local = title.replace(/^(\p{Script=Han}+) [a-z ]+$/u, "$1");
    return validCoordinate(...place.point) && names.some(name =>
      contains(title, name) || (local.length >= 3 && name.endsWith(local)));
  });
  if (!centers.length) return [];
  const target = entry(selected, names);
  const image = selected.imageUrl?.split("?")[0];
  const observed = new Set(terms(shot.keywords).map(group => group[0]));
  const groups = terms([...shot.keywords, ...intent.keywords]).filter(group => !group.some(word => names.includes(word)));
  const observations = photos.flatMap(photo => {
    const geo = photo.geo;
    const accuracy = geo?.accuracyM ?? 0;
    if (!photo._id || photo._id === selected._id || /^(drafts|versions)\./.test(photo._id) ||
      (selected.assetId && photo.assetId === selected.assetId) || (image && image === photo.imageUrl?.split("?")[0]) ||
      photo.isHidden || geo?.visibility === "private" || geo?.visibility === "approximate" ||
      geo?.source === "estimated" || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100) return [];
    const legacy = !geo?.source && geo?.latitude == null && geo?.longitude == null &&
      /^\s*-?\d+(?:\.\d+)?\s*[,，\s]\s*-?\d+(?:\.\d+)?\s*$/.test(photo.location ?? "");
    if (!legacy && !((geo?.source === "manual" || geo?.source === "exif") && validCoordinate(geo.latitude, geo.longitude))) return [];
    const row = entry(photo, names);
    const point = row.point;
    if (!point || (target.point && km(target.point, point) < 0.005)) return [];
    const distance = Math.min(...centers.map(place => km(point, place.point)));
    // Reject points copied from the landmark pin, including rounded copies.
    if (distance < Math.max(0.04, accuracy / 1000)) return [];
    return [{ row, point, distance, legacy, minutes: Math.abs(row.time - target.time) / 60_000 }];
  });

  // Check conflicting fixes before removing observations far from the landmark.
  const gap = observations.reduce((min, obs) => obs.minutes < min ? obs.minutes : min, Infinity);
  const timed = gap <= 45;
  const peers = observations.filter(obs => timed ? obs.minutes <= Math.min(gap + 12, 45)
    : target.day === obs.row.day && !Number.isFinite(obs.minutes));
  if (peers.some(obs => obs.distance > 3 || km(obs.point, peers[0].point) > 2)) return [];
  const candidates = (peers.length ? peers : observations).flatMap(obs => {
    const { row, point, distance, legacy, minutes } = obs;
    const { photo, text } = row;
    const album = sameAlbum(selected, photo);
    const shared = groups.flatMap(group => {
      const word = group.find(term => text.some(field => contains(field, term)));
      return word ? [{ word, specific: observed.has(group[0]) && !broad.has(group[0]) }] : [];
    });
    const scene = shared.some(hit => hit.specific);
    const named = row.area >= 0 && row.area !== 3;
    if (timed) {
      if (shot.match === "uncertain" && (minutes > 12 || (!scene && !named && !album))) return [];
      if (minutes > 20 && !scene && !named && !album) return [];
    } else {
      if (shot.match !== "likely" || legacy || distance > 1.5) return [];
      if (peers.length ? !album && !scene : !scene || (!named && shared.length < 2)) return [];
    }
    const time = timed ? minutes < 1 ? "相隔不足一分钟" : "相隔约 " + Math.round(minutes) + " 分钟"
      : peers.length ? album ? "同日同相册" : "同日拍摄" : "";
    const where = distance < 1 ? Math.round(distance * 100) * 10 + " 米" : distance.toFixed(1) + " 公里";
    const source = legacy ? "旧照片坐标" : photo.geo?.source === "exif" ? "照片 GPS" : "手动定位";
    const detail = [source, time, shared.slice(0, 2).map(hit => hit.word).join("、"), "距" + intent.place + "约 " + where]
      .filter(Boolean).join(" · ");
    const score = (timed ? minutes : 0) + (legacy ? 5 : 0) - Number(album) - Number(named) - Math.min(3, shared.length);
    return [{ score, place: {
      title: photo.title || photo.spot || photo.sourceFilename || "图库参考照片",
      detail, point, photoId: photo._id, imageUrl: photo.imageUrl, estimated: true,
    } }];
  }).sort((a, b) => a.score - b.score || a.place.photoId.localeCompare(b.place.photoId));
  const results: PhotoPlace[] = [];
  for (const { place } of candidates) {
    if (km(place.point, candidates[0].place.point) > 2) return [];
    if (results.length < 2 && !results.some(other => km(other.point, place.point) < 0.03)) results.push(place);
  }
  return results;
}
