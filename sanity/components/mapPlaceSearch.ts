import { validCoordinate, type Coordinate } from "./photoMapPosition.ts";

export type PlaceResult = {
  title: string;
  detail?: string;
  point: Coordinate;
  url?: string;
};
type Page = {
  title: string;
  pageid: number;
  index?: number;
  description?: string;
  langlinks?: { title: string }[];
  coordinates?: { lat: number; lon: number }[];
};
type Lookup = { pages?: Page[]; redirects?: { from: string; to: string }[] };

const cache = new Map<string, PlaceResult[]>();

async function wiki(language: string, params: Record<string, string>, signal: AbortSignal): Promise<Lookup> {
  const url = new URL("https://" + language + ".wikipedia.org/w/api.php");
  url.search = new URLSearchParams({
    origin: "*", action: "query", format: "json", formatversion: "2",
    redirects: "1", colimit: "20", ...params,
  }).toString();
  const response = await fetch(url, {
    signal, credentials: "omit", referrerPolicy: "no-referrer",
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
  if (point && validCoordinate(point.lat, point.lon)) return [point.lat, point.lon];
}

// Search only after an explicit submit. Many Chinese landmark articles omit
// coordinates, so look up their linked English titles in one additional request.
export async function searchPlaces(input: string, signal: AbortSignal): Promise<PlaceResult[]> {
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
  const ordered = pages.filter(page => page.title && page.pageid)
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
      title: page.title, detail: page.description || alternate, point,
      url: "https://" + language + ".wikipedia.org/?curid=" + page.pageid,
    });
    if (results.length === 5) break;
  }
  if (!partial && !signal.aborted) {
    if (cache.size >= 24) cache.delete(cache.keys().next().value!);
    cache.set(term, results);
  }
  return results;
}
