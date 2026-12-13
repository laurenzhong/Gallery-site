import type { Map as LeafletMap, Marker } from "leaflet";

// Move only the label. In particular a loop's two ends can be metres apart,
// and moving the Leaflet coordinates would change their position on zoom.
export function spaceRouteMarkers(map: LeafletMap, markers: Marker[], pin = false) {
  const radius = pin ? 26 : 18;
  const step = pin ? 30 : 24;
  const lift = pin ? 17 : 0;
  const offsets = [[0, 0]];
  for (const d of [step, 2 * step]) {
    offsets.push([-d, 0], [d, 0], [0, -d], [0, d], [-d, -d], [d, -d], [-d, d], [d, d]);
  }
  const controls = map.getContainer().parentElement?.querySelector<HTMLElement>(
    ".photo-map-experiment__controls, .trail-route-map-panel__controls",
  );
  function layout() {
    const { x: width, y: height } = map.getSize();
    if (!width || !height) return;
    const right = controls?.offsetLeft ?? width;
    const bottom = controls ? controls.offsetTop + controls.offsetHeight : 0;
    const points = markers.map(marker => map.latLngToContainerPoint(marker.getLatLng()));
    const crowded = points.map((point, i) => points.some((other, j) => i !== j && point.distanceTo(other) < 2 * radius));
    const placed: { x: number; y: number }[] = [];
    // Keep isolated stations fixed before finding space for nearby pairs.
    [...points.keys()].sort((a, b) => Number(crowded[a]) - Number(crowded[b])).forEach(index => {
      const label = markers[index].getElement();
      if (!label) return;
      label.style.translate = "";
      label.style.removeProperty("--station-line");
      const point = points[index];
      if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return;
      // Keep the label inside the visible map even when a pan leaves the
      // recorded point under the controls or the bottom attribution strip.
      const y = Math.max(radius, Math.min(point.y - lift, height - radius - 24));
      const x = Math.max(radius, Math.min(point.x, (y - radius < bottom ? right : width) - radius));
      const offset = offsets.find(([dx, dy]) => {
        if (crowded[index] && !dx && !dy) return false;
        const cx = x + dx, cy = y + dy;
        if (cx < radius || cx > width - radius || cy < radius || cy > height - radius - 24) return false;
        if (cx + radius > right && cy - radius < bottom) return false;
        return placed.every(p => Math.hypot(p.x - cx, p.y - cy) >= 2 * radius);
      });
      const cx = x + (offset?.[0] ?? 0), cy = y + (offset?.[1] ?? 0);
      placed.push({ x: cx, y: cy });
      const dx = cx - point.x, dy = cy - point.y + lift;
      if (dx || dy) {
        label.style.translate = `${dx}px ${dy}px`;
        const toY = lift - dy;
        const line = Math.max(0, Math.hypot(dx, toY) - radius + 3);
        label.style.setProperty("--station-line", `rotate(${Math.atan2(toY, -dx)}rad) translateX(${radius - 3}px) scaleX(${line})`);
      }
    });
  }
  layout();
  map.on("moveend resize", layout);
  return () => { map.off("moveend resize", layout); };
}
