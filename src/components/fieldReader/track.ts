import { maclehoseSection2 } from "../../data/routes/maclehoseSection2";
import type { RouteCoordinate } from "../../data/storyRoutes";
import profile from "./profile.json";

// The GPX elevation samples follow the same 741 points as the existing map.
// Interpolate in metres so switches between short and long segments stay smooth.
export const { track, stops } = maclehoseSection2;
export const { distanceM, elevationM, ascentM } = profile;
export const stopDistances = stops.map(stop => distanceM[stop.trackIndex]);
export const total = distanceM.at(-1)!;
export const numberLabel = (i: number) => String(i + 1).padStart(2, "0");
export const km = (metres: number) => (metres / 1000).toFixed(2);
export const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export const mix = (a: number, b: number, fraction: number) => a + (b - a) * fraction;

export function interval(points: number[], at: number) {
  let left = 0, right = points.length - 1;
  while (right - left > 1) {
    const middle = (left + right) >> 1;
    if (points[middle] <= at) left = middle;
    else right = middle;
  }
  const gap = points[right] - points[left];
  return { left, right, t: gap ? clamp((at - points[left]) / gap) : 0 };
}

export function alongTrack(metres: number) {
  const { left, right, t } = interval(distanceM, metres);
  const coordinate: RouteCoordinate = [
    mix(track[left][0], track[right][0], t),
    mix(track[left][1], track[right][1], t),
  ];
  const height = Math.round(mix(elevationM[left], elevationM[right], t));
  return { coordinate, height, metres, progress: metres / total };
}
export type TrackSample = ReturnType<typeof alongTrack>;
