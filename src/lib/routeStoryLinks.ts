import { atlasDefaults } from "./atlasSettings.ts";

export const trailId = "maclehose-section-2";

export function routeStoryHref(routeId: string, stopId?: string) {
  if (routeId === trailId) {
    const index = atlasDefaults.stations.findIndex(station => station.id === stopId);
    return index < 0 ? "/field-notes" : `/field-notes?stop=${index}`;
  }
  const query = new URLSearchParams({ route: routeId });
  if (stopId) query.set("stop", stopId);
  return `/map/route?${query}`;
}

// Old bookmarks use station IDs. Keep the reader's zero-based links and
// replace the current entry so Back still returns to the original map.
export function migratedStoryUrl(url: URL) {
  if (!/^\/map\/route\/?$/.test(url.pathname) || url.searchParams.get("route") !== trailId) return;
  const next = new URL(routeStoryHref(trailId, url.searchParams.get("stop") ?? undefined), url);
  for (const [key, value] of url.searchParams) {
    if (!["route", "stop", "area", "photo"].includes(key)) next.searchParams.append(key, value);
  }
  next.hash = url.hash;
  return next;
}
