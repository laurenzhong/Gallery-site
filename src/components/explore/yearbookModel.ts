import type { YearbookSettings } from "../../lib/galleryFeatures";
import type { Frame } from "./catalog";
import sunData from "./sun-data.json" with { type: "json" };

// The legacy notes include prose. Only use named places from the archive
// or these explicit labels when no place is supplied by the CMS.
const placeLabels = new Set(["石塘度假区", "武汉江滩", "浙东大雷山雪顶"]);
export const pad = (n: number) => String(n).padStart(2, "0");

function colourFamily(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const high = Math.max(r, g, b), low = Math.min(r, g, b), range = high - low;
  if (high < 40) return "墨黑";
  if (low > 212) return "浅白";
  if (range < 24) return high < 105 ? "深灰" : "银灰";
  const hue = ((high === r ? (g - b) / range : high === g ? 2 + (b - r) / range : 4 + (r - g) / range) * 60 + 360) % 360;
  return hue < 18 || hue >= 340 ? "红" : hue < 46 ? "橙棕" : hue < 70 ? "黄" :
    hue < 160 ? "绿" : hue < 192 ? "青" : hue < 260 ? "蓝" : "紫";
}

function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function describeYear(frames: Frame[], choices: YearbookSettings["months"] = []) {
  const months = new Map<string, Frame[]>();
  const places = new Map<string, number>();
  const colours = new Map<string, string[]>();
  let named = 0, coloured = 0;
  for (const frame of frames) {
    const month = frame.at.slice(5, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(frame);
    if (frame.photo.place || placeLabels.has(frame.place)) {
      places.set(frame.place, (places.get(frame.place) ?? 0) + 1);
      named++;
    }
    const hex = frame.palette[0];
    if (!/^#[0-9a-f]{6}$/i.test(hex)) continue;
    const family = colourFamily(hex);
    if (!colours.has(family)) colours.set(family, []);
    colours.get(family)!.push(hex);
    coloured++;
  }
  const pages = [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => {
    // Match only within this month's public photos, including after a date correction.
    const choice = choices.find(item => item.month === list[0].at.slice(0, 7));
    const main = list.find(p => p.hash === choice?.main) ?? list.find(p => p.story) ?? list[0];
    const other = list.find(p => p !== main && p.hash === choice?.other)
      ?? list.find(p => p.at.slice(0, 10) !== main.at.slice(0, 10))
      ?? list.find(p => p !== main);
    return { month, main, other, count: list.length };
  });
  const totals = [
    [String(frames.length), "张照片"],
    [String(new Set(frames.map(p => p.at.slice(0, 10))).size), "个拍摄日"],
    [mostCommon(frames.filter(p => !p.at.endsWith("T00:00:00")).map(p => p.at.slice(11, 13) + ":00")) ?? "—", "最常拍摄的小时"],
    [mostCommon(frames.flatMap(p => p.focal ? [p.focal] : [])) ?? "—", "记录最多的焦段"],
  ];
  const tones = [...colours].sort((a, b) => b[1].length - a[1].length).map(([name, values]) => ({
    name, count: values.length, hex: values.sort()[Math.floor(values.length / 2)],
  }));
  const located = frames.filter(p => p.photo.coordinateVisibility !== "private" && Object.hasOwn(sunData, p.hash)).length;
  return { pages, totals, tones, places, located, named, coloured };
}
