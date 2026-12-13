import type { Frame } from "./catalog";

function rgb(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

function distance(a: number[], b: number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function nearest(colours: string[], target: string) {
  const channels = rgb(target);
  return colours.reduce((best, hex) => distance(rgb(hex), channels) < distance(rgb(best), channels) ? hex : best);
}

const seeds = [
  "#b42c39", "#e67c31", "#edc457", "#85a535", "#29684a", "#44aba2",
  "#469bca", "#223d91", "#785487", "#b25b86", "#e7e4de", "#141619",
];

// Snap to colours from the archive. Keep the slider usable for sparse catalogues.
export function colourScale(frames: readonly Frame[]) {
  const tones = [...new Set(frames.flatMap(frame => frame.palette))];
  if (tones.length < 2) return seeds;
  const list = [...new Set(seeds.map(seed => nearest(tones, seed)))];
  return list.length > 1 ? list : seeds;
}

export function nearestStep(swatches: string[], tone: string) {
  return Math.round(1000 * swatches.indexOf(nearest(swatches, tone)) / (swatches.length - 1));
}

export function sample(swatches: string[], step: number) {
  const position = step / 1000 * (swatches.length - 1);
  const i = Math.floor(position);
  const start = rgb(swatches[i]), end = rgb(swatches[i + 1] ?? swatches[i]);
  return "#" + start.map((channel, j) =>
    Math.round(channel + (end[j] - channel) * (position - i)).toString(16).padStart(2, "0")
  ).join("");
}

function family(frame: Frame) {
  // Use the strongest chromatic swatch, discounting less dominant colours.
  // Near-neutral frames follow the hue wheel, ordered from dark to light.
  const best = frame.palette.map((hex, i) => {
    const [r, g, b] = rgb(hex);
    const top = Math.max(r, g, b), range = top - Math.min(r, g, b);
    const hue = range ? 60 * (r === top ? (g - b) / range : g === top ? 2 + (b - r) / range : 4 + (r - g) / range) : 0;
    return { hue: (hue + 375) % 360, score: range / (1 + i * .17), top };
  }).reduce((a, b) => a.score >= b.score ? a : b);
  return best.score < 17 ? 360 + rgb(frame.palette[0])[0] : best.hue + best.top / 3000;
}

export function byColour(order: readonly Frame[], tone: string | null) {
  const target = tone && rgb(tone);
  return order.map(frame => ({
    frame,
    score: !frame.palette.length ? Infinity :
      target ? Math.min(...frame.palette.map((hex, index) => distance(rgb(hex), target) + index * 6)) : family(frame),
  })).sort((a, b) => a.score - b.score).map(({ frame }) => frame);
}
