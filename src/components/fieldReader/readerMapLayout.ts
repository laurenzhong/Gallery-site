import type { RouteCoordinate } from "../../data/storyRoutes";

export type Point = { x: number; y: number };
export type Obstacle = { left: number; top: number; right: number; bottom: number };

export function project([lat, lng]: RouteCoordinate) {
  return { x: (lng + 180) / 360, y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 };
}

export function extent(points: Point[]) {
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const west = Math.min(...xs), east = Math.max(...xs), north = Math.min(...ys), south = Math.max(...ys);
  return { x: (west + east) / 2, y: (north + south) / 2, width: east - west, height: south - north };
}

// Reserve a finger's width for the controls on the right and keep the bottom
// station clear of the attribution. Only the base tiles need an integer zoom.
export function trailView(width: number, height: number, bounds: { width: number; height: number }) {
  const controls = 52;
  const space = { width: Math.max(1, width - 44 - controls), height: Math.max(1, height - 44 - 20) };
  const fit = Math.log2(Math.min(space.width / bounds.width, space.height / bounds.height) / 256);
  const overview = Math.min(17, Math.max(8, fit));
  // Skip a nearly identical first step when the track already fills the map.
  const first = Math.floor(overview + 0.25) + 1;
  return { overview, first, follow: Math.max(13, first), shift: controls / 2 };
}

// Keep each of the six stops independently tappable even on the small overview.
// Offset labels only, never the route, and connect them to the true positions.
export function placeStops(points: Point[], width: number, height: number, obstacles: Obstacle[]) {
  const placed: Point[] = [];
  return points.map(point => {
    if (point.x < 0 || point.x > width || point.y < 0 || point.y > height) return;
    const outward = point.x < width / 2 ? -1 : 1;
    // The close coastal stops run north to south. Prefer a small sideways
    // displacement so their order on the trail is still apparent.
    for (const dy of [0, 24, -24, 44, -44]) {
      for (const dx of [0, 16, -16, 24, -24, 32, -32, 40, -40, 48, -48, 56, -56]) {
        const x = point.x + dx * outward, y = point.y + dy;
        if (x < 21 || x > width - 21 || y < 21 || y > height - 21) continue;
        if (obstacles.some(r => x - 21 < r.right && x + 21 > r.left && y - 21 < r.bottom && y + 21 > r.top)) continue;
        if (placed.some(p => Math.hypot(p.x - x, p.y - y) < 42)) continue;
        placed.push({ x, y });
        return { x: x - point.x, y: y - point.y };
      }
    }
  });
}
