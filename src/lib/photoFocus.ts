export type PhotoFocus = { x: number; y: number };

export function imageHotspot(point: PhotoFocus) {
  const center = (value: number) => Math.max(0.001, Math.min(0.999, value));
  const x = center(point.x);
  const y = center(point.y);
  return {
    _type: "sanity.imageHotspot", x, y,
    width: Math.min(0.16, 2 * x, 2 * (1 - x)),
    height: Math.min(0.16, 2 * y, 2 * (1 - y)),
  };
}

// CSS percentages describe the offset within the *overflow*, not the image.
// Centre the subject wherever the crop allows, then stop at the image edge.
export function coverPosition(focus: PhotoFocus | null | undefined, width: number, height: number, ratio?: number) {
  if (!focus || ![focus.x, focus.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return;
  const percent = (n: number) => Number((100 * n).toFixed(3)) + "%";
  // In a viewport-dependent frame preserve the subject's relative position.
  if (!ratio || !(width > 0 && height > 0)) return percent(focus.x) + " " + percent(focus.y);
  const offset = (point: number, visible: number) => visible >= 1 ? "50%"
    : percent(Math.max(0, Math.min(1, (point - visible / 2) / (1 - visible))));
  const scale = width / height / ratio;
  return offset(focus.x, 1 / scale) + " " + offset(focus.y, scale);
}
