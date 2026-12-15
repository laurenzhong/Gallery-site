import { validCoordinate } from "../../src/lib/photoMetadata.mjs";
import type { Coordinate } from "./photoMapPosition.ts";

export type PlaceResult = {
  title: string;
  detail?: string;
  point: Coordinate;
  url?: string;
  provider?: "osm" | "wiki";
  estimated?: boolean;
};
type Page = {
  title: string;
  pageid: number;
  index?: number;
  description?: string;
  langlinks?: { title: string }[];
  coordinates?: { lat: number; lon: number; globe?: string }[];
};
type Lookup = { pages?: Page[]; redirects?: { from: string; to: string }[] };

const cache = new Map<string, PlaceResult[]>();
const mapCache = new Map<string, PlaceResult[]>();

function remember(store: Map<string, PlaceResult[]>, key: string, results: PlaceResult[]) {
  if (store.size >= 24) store.delete(store.keys().next().value!);
  store.set(key, results);
}

async function wiki(language: string, params: Record<string, string>, signal: AbortSignal): Promise<Lookup> {
  const url = new URL("https://" + language + ".wikipedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*", action: "query", format: "json", formatversion: "2",
    redirects: "1", colimit: "20", ...params,
  }).toString();
  const response = await fetch(url, {
    signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    headers: { "Api-User-Agent": "GalleryPhotoMap/1.0 (https://queenstown.top)" },
  });
  if (response.status === 429) throw new Error("搜索次数过多，请稍后重试，或直接在地图上选点。");
  if (!response.ok) throw new Error("地名搜索暂时不可用，请直接在地图上选点。");
  const data = await response.json();
  if (data.error) throw new Error("没有完成搜索，请稍后重试。");
  return data.query ?? {};
}

function getPoint(page: Page): Coordinate | undefined {
  const point = page.coordinates?.[0];
  if (point && (!point.globe || point.globe === "earth") && validCoordinate(point.lat, point.lon)) return [point.lat, point.lon];
}

// Search only after an explicit submit. Many Chinese landmark articles omit
// coordinates, so look up their linked English titles in one additional request.
export async function searchPlaces(input: string, signal: AbortSignal): Promise<PlaceResult[]> {
  signal.throwIfAborted();
  const term = input.trim().replace(/\s+/g, " ");
  if (!term) return [];
  const cached = cache.get(term);
  if (cached) return cached;
  const language = /\p{Script=Han}/u.test(term) ? "zh" : "en";
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const { pages = [] } = await wiki(language, {
    generator: "search", gsrsearch: term, gsrlimit: "8",
    prop: "coordinates|description|langlinks", lllang: "en", lllimit: "20",
  }, timeout);
  const ordered = pages.filter(page => typeof page.title === "string" && page.title.trim() && Number.isSafeInteger(page.pageid) && page.pageid > 0)
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
  const points = new Map<string, Coordinate>();
  const missing = ordered.flatMap(page => !getPoint(page) && page.langlinks?.[0]?.title ? [page.langlinks[0].title] : []);
  let partial = false;
  if (language === "zh" && missing.length) {
    try {
      const linked = await wiki("en", { titles: missing.join("|"), prop: "coordinates" }, timeout);
      for (const page of linked.pages ?? []) {
        const point = getPoint(page);
        if (point) points.set(page.title, point);
      }
      for (const { from, to } of linked.redirects ?? []) {
        const point = points.get(to);
        if (point) points.set(from, point);
      }
    } catch (error) {
      if (signal.aborted || !ordered.some(getPoint)) throw error;
      partial = true;
    }
  }
  const results: PlaceResult[] = [];
  for (const page of ordered) {
    const alternate = page.langlinks?.[0]?.title;
    const point = getPoint(page) ?? (alternate && points.get(alternate));
    if (!point || results.some(item => item.point[0] === point[0] && item.point[1] === point[1])) continue;
    results.push({
      provider: "wiki", title: page.title, detail: page.description || alternate, point,
      url: "https://" + language + ".wikipedia.org/?curid=" + page.pageid,
    });
    if (results.length === 5) break;
  }
  signal.throwIfAborted();
  if (!partial) remember(cache, term, results);
  return results;
}

// Photon indexes local OSM names. Separate a city from a landmark, leaving
// the landmark intact (for example, 京都 清水寺 rather than 京都 清水 寺).
function mapQuery(term: string) {
  let query = term.replace(/[，、,·]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^\p{Script=Han}{4,}$/u.test(query) && typeof Intl.Segmenter === "function") {
    const first = new Intl.Segmenter("zh", { granularity: "word" }).segment(query).containing(0)?.segment;
    if (first && first.length >= 2 && query.length - first.length >= 2) {
      query = first + " " + query.slice(first.length);
    }
  }
  // Use the local script for Hong Kong without changing names in other cities.
  if (/^香港|^西贡[区區]$|^维多利亚港$|^维港$|^太平山顶$/.test(query)) {
    query = query.replace(/西贡区?/g, name => name.length === 3 ? "西貢區" : "西貢")
      .replace(/维多利亚港|维港/g, "維多利亞港").replace(/太平山顶/g, "太平山頂")
      .replace(/九龙/g, "九龍").replace(/大屿山/g, "大嶼山").replace(/湾仔/g, "灣仔");
  }
  return query;
}

type Feature = {
  properties?: Record<string, unknown>;
  geometry?: { type?: string; coordinates?: unknown };
};
function osmPlaces(features: Feature[]) {
  const results: PlaceResult[] = [];
  for (const feature of features) {
    const props = feature?.properties;
    const coordinates = feature?.geometry?.coordinates;
    if (!props || feature.geometry?.type !== "Point" || !Array.isArray(coordinates)) continue;
    const [lng, lat] = coordinates;
    if (!validCoordinate(lat, lng) || typeof props.name !== "string" || !props.name.trim()) continue;
    const title = props.name.trim();
    const area = [props.street, props.locality, props.district, props.city, props.state, props.country]
      .filter((item): item is string => typeof item === "string" && !!item.trim() && item !== title);
    const kind = props.osm_type === "N" ? "node" : props.osm_type === "W" ? "way" : props.osm_type === "R" ? "relation" : undefined;
    const url = kind && typeof props.osm_id === "number" && Number.isSafeInteger(props.osm_id) && props.osm_id > 0
      ? `https://www.openstreetmap.org/${kind}/${props.osm_id}` : undefined;
    if (results.some(item => (url && item.url === url) || (item.point[0] === lat && item.point[1] === lng))) continue;
    results.push({ provider: "osm", title, point: [lat, lng], detail: [...new Set(area)].join(" · "), url });
    if (results.length === 5) break;
  }
  return results;
}

async function photon(query: string, signal: AbortSignal) {
  const cached = mapCache.get(query);
  if (cached) return cached;
  const url = new URL("https://photon.komoot.io/api/");
  url.search = new URLSearchParams({ q: query, limit: "8", lang: /\p{Script=Latin}/u.test(query) ? "en" : "default" }).toString();
  try {
    signal.throwIfAborted();
    const response = await fetch(url, {
      signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error",
    });
    if (!response.ok) return;
    const data = await response.json();
    signal.throwIfAborted();
    if (!Array.isArray(data?.features)) return;
    const results = osmPlaces(data.features);
    remember(mapCache, query, results);
    return results;
  } catch {
    // A provider outage can use the encyclopedia. Caller aborts are checked below.
    return;
  }
}

// Only called on explicit submit. The two spellings of 西贡 return distinct
// places in Photon. Keep both interpretations without assuming a city.
export async function searchMapPlaces(input: string, signal: AbortSignal): Promise<PlaceResult[]> {
  signal.throwIfAborted();
  const term = input.trim().replace(/\s+/g, " ");
  const query = mapQuery(term);
  if (!query) return [];
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(5500)]);
  const places = await photon(query, timeout);
  signal.throwIfAborted();
  if (places && (query === "西贡" || query === "西貢")) {
    const alternate = await photon(query === "西贡" ? "西貢" : "西贡", timeout);
    signal.throwIfAborted();
    if (alternate?.length) {
      return [...places.slice(0, 1), ...alternate.slice(0, 2), ...places.slice(1), ...alternate.slice(2)]
        .filter((p, i, list) => list.findIndex(other => other.point[0] === p.point[0] && other.point[1] === p.point[1]) === i)
        .slice(0, 5);
    }
  }
  return places?.length ? places : searchPlaces(term, signal);
}
