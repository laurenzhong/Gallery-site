import { searchIntent } from "../../src/lib/mapSearchIntent.mjs";
import {
  mapLabel, nearbyMapViewpoints, searchMapPlaces, viewpointRadiusKm, type PlaceResult,
} from "./mapPlaceSearch.ts";

function normalize(text: string) {
  return mapLabel(text.normalize("NFKC").toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, "")
    .replace(/(?:觀景(?:平?台|點|處)|[眺瞭]望台)$/u, "觀景台")
    .replace(/\b(?:viewing (?:point|platform)|observation (?:deck|platform)|lookout|overlook)$/, "viewpoint");
}

// A bilingual OSM title contains two exact names. Substring matches such
// as "Po Pin Chau" in "Po Pin Chau Teng" must not become extra anchors.
function labels(title: string) {
  const text = normalize(title);
  const bilingual = text.match(/^([\p{Script=Han}\d]+) ([\p{Script=Latin}\d ]+)$/u);
  return bilingual ? [text, normalize(bilingual[1]), bilingual[2]] : [text];
}

function named(place: PlaceResult, name: string) {
  const term = normalize(name);
  return labels(place.title).some(label => {
    if (!label || !term.endsWith(label)) return false;
    if (term === label) return true;
    // A regional prefix is allowed only when the result confirms it.
    if (!/\p{Script=Han}/u.test(label)) return false;
    let prefix = term.slice(0, -label.length);
    for (const part of (place.detail ?? "").split(" · ").reverse()) {
      const area = labels(part).find(word => /^\p{Script=Han}+$/u.test(word));
      if (!area) continue;
      const short = area.replace(/[市區縣省鎮]$/, "");
      if (prefix.startsWith(area)) prefix = prefix.slice(area.length);
      else if (short.length >= 2 && prefix.startsWith(short)) prefix = prefix.slice(short.length);
    }
    return !prefix;
  });
}

export function matchesViewpoint(place: PlaceResult, names: string[]): boolean {
  if (place.osmTag && place.osmTag !== "tourism:viewpoint") return false;
  return names.some(name => typeof name === "string" && name.length <= 100 &&
    !/^(?:觀景台|展望台|viewpoint)$/.test(normalize(name)) && named(place, name));
}

function officialViewOf(place: PlaceResult, landmark: PlaceResult) {
  return labels(place.title).some(label => {
    const base = label.replace(/(?:觀景台|展望台| viewpoint)$/, "");
    return base.length >= 2 && base !== label && labels(landmark.title).includes(base);
  });
}

function distanceKm(a: PlaceResult, b: PlaceResult) {
  const rad = Math.PI / 180;
  const [lat, lon] = a.point;
  const [otherLat, otherLon] = b.point;
  const h = Math.sin((lat - otherLat) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(otherLat * rad) * Math.sin((lon - otherLon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// Only the typed public landmark goes to geocoding. Check all model-proposed
// names locally against mapped viewpoints, never send them to a map service.
export async function searchMapViewpoints(input: string, names: string[], signal: AbortSignal):
  Promise<{ landmarks: PlaceResult[]; viewpoints: PlaceResult[] }> {
  signal.throwIfAborted();
  const term = searchIntent({ place: input, aliases: [], keywords: [], date: "", recent: false }, input)?.place;
  if (!term) return { landmarks: [], viewpoints: [] };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  const places = await searchMapPlaces(term, deadline);
  signal.throwIfAborted();
  const landmarks = places.filter(p => p.url && p.osmTag !== "tourism:viewpoint" && named(p, term));
  const viewpoints: PlaceResult[] = [];
  const anchor = landmarks[0];
  if (!anchor || landmarks.some(p => distanceKm(anchor, p) > viewpointRadiusKm)) {
    return { landmarks, viewpoints };
  }

  function collect(candidates: PlaceResult[]) {
    for (const place of candidates) {
      if (place.provider !== "osm" || place.osmTag !== "tourism:viewpoint" || !place.url) continue;
      if (distanceKm(anchor, place) > viewpointRadiusKm ||
          landmarks.some(p => place.url === p.url || distanceKm(place, p) < 0.01 ||
            labels(p.title).some(name => named(place, name)))) continue;
      const duplicate = viewpoints.find(p => place.url === p.url || distanceKm(place, p) < 0.01);
      if (duplicate) {
        // Reverse lookup can supply the bilingual label for an English result.
        if (place.url === duplicate.url && labels(place.title).includes(normalize(duplicate.title))) {
          duplicate.title = place.title;
          duplicate.detail = place.detail;
        }
        continue;
      }
      const sameName = officialViewOf(place, anchor);
      if (sameName || matchesViewpoint(place, names)) {
        viewpoints.push({ ...place, estimated: true, ...(sameName && { viewpointOfLandmark: true as const }) });
      }
    }
  }
  collect(places);

  // A single additional request covers the entire batch, even when several
  // photos suggest different names. Query only the public landmark's point.
  const missing = names.some(name => typeof name === "string" && name.trim() &&
    !named(anchor, name) && !viewpoints.some(p => matchesViewpoint(p, [name])));
  if (missing || !viewpoints.some(place => place.viewpointOfLandmark)) {
    const nearby = await nearbyMapViewpoints(anchor, deadline).catch(error => {
      if (!deadline.aborted) throw error;
      return [];
    });
    signal.throwIfAborted();
    collect(nearby);
  }
  return { landmarks, viewpoints };
}
