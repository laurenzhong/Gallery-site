// Treat camera times as local wall clocks. UTC arithmetic keeps DST and the
// server's timezone out of the comparison. A date by itself has no clock time.
const dayMs = 86_400_000;
function capture(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d)?$/.test(value)) return;
  const iso = value.length === 10 ? value + "T00:00:00" : value;
  const ms = Date.parse(iso + "Z");
  if (!Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(iso) || iso.startsWith("0000")) return;
  return { day: Math.floor(ms / dayMs), time: value.length === 10 ? undefined : ms };
}

function km(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.latitude - b.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) *
    Math.sin((a.longitude - b.longitude) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function surrounds(rows) {
  return rows.some(row => row.direction < 0) && rows.some(row => row.direction > 0);
}

// Only borrow actual observations. Filter here, before paying for inference.
export function prepareTrip(target, references) {
  const date = capture(target?.capturedAt);
  if (!date || !target.id || !target.assetId || target.latitude != null || target.longitude != null ||
      !Array.isArray(references)) return;
  const ids = new Set([target.id]);
  const assets = new Set([target.assetId]);
  const candidates = [];
  for (const ref of references) {
    if (!ref?.id || !ref.assetId || ids.has(ref.id) || assets.has(ref.assetId) ||
        ref.source === "estimated" || !Number.isFinite(ref.latitude) || Math.abs(ref.latitude) > 90 ||
        !Number.isFinite(ref.longitude) || Math.abs(ref.longitude) > 180) continue;
    const other = capture(ref.capturedAt);
    if (!other || Math.abs(other.day - date.day) > 1) continue;
    const days = other.day - date.day;
    const minutes = date.time == null || other.time == null ? undefined : (other.time - date.time) / 60_000;
    ids.add(ref.id);
    assets.add(ref.assetId);
    candidates.push({
      ref, days, direction: Math.sign(minutes ?? days), gap: minutes == null ? Infinity : Math.abs(minutes),
      sameAlbum: Boolean(target.albumId && target.albumId === ref.albumId),
    });
  }
  if (!candidates.length) return;
  const nearest = candidates.reduce((min, row) => Math.min(min, row.gap), Infinity);
  // A tight window stops a second city visited later that day from competing
  // with the shots taken a few minutes either side of the missing GPS fix.
  const nearby = nearest <= 180;
  const window = Math.min(180, nearest + Math.max(25, nearest));
  let rows = nearby ? candidates.filter(row => row.gap <= window) : candidates.filter(row => !row.days);
  if (!rows.length) {
    // A whole day without GPS needs consistent evidence on BOTH bordering days.
    if (!surrounds(candidates)) return;
    rows = candidates;
  }
  // A shared photographic subject cannot resolve travel between different cities.
  if (rows.some((row, i) => rows.some((other, j) => j < i && km(row.ref, other.ref) > 40))) return;
  return { rows, nearby };
}

// People, sky and generic landscapes tell us little about a shooting location.
const scenes = {
  mountain: "山体", forest: "森林", architecture: "建筑", city: "城市",
  river: "河流", ocean: "海洋", road: "道路", flower: "花朵", plant: "植物",
};

function matchingTags(tags, allowed) {
  return new Set(Array.isArray(tags) ? tags.filter(tag => allowed.includes(tag)) : []);
}

function placeName(value) {
  if (typeof value !== "string") return;
  const name = value.normalize("NFKC").toLowerCase().replace(/\s/g, "");
  if (name.length >= 2 && name.length <= 80 && !["未知", "不详", "无法判断", "unknown", "none", "null"].includes(name)) return name;
}

function timeClue(row) {
  const day = row.days < 0 ? "前一天" : row.days > 0 ? "后一天" : "同一天";
  if (!Number.isFinite(row.gap)) return day + "拍摄";
  if (!row.gap) return "同一秒拍摄";
  if (row.gap < 1) return "拍摄间隔不足一分钟";
  return row.gap < 120 ? "拍摄相隔约 " + Math.round(row.gap) + " 分钟"
    : "拍摄相隔约 " + Math.round(row.gap / 60) + " 小时";
}

export function suggestTripLocation(trip, visual) {
  if (!trip?.rows?.length) return;
  const { rows, nearby } = trip;
  const subjects = matchingTags(visual?.subjects, Object.keys(scenes));
  const conditions = matchingTags(visual?.conditions, ["sunrise", "sunset", "night", "fog", "rain", "snow"]);
  const landmark = placeName(visual?.landmark);
  const ranked = rows.map(row => {
    const { ref, gap, sameAlbum } = row;
    const shared = [...subjects].filter(tag => Array.isArray(ref.subjects) && ref.subjects.includes(tag));
    const weather = [...conditions].some(tag => Array.isArray(ref.conditions) && ref.conditions.includes(tag));
    const match = landmark && (landmark === placeName(ref.spot) ? "拍摄点" :
      landmark === placeName(ref.place) ? "地点标签" : undefined);
    // Time dominates for photos taken minutes apart. Scene and album help
    // choose among nearby stops, but cannot supply a coordinate themselves.
    const score = (nearby ? 5 / (1 + gap / 20) : 0) + (sameAlbum ? 1 : 0) +
      Math.min(2, shared.length) * 1.5 + (weather ? 0.5 : 0) + (match ? 3 : 0);
    return { ...row, shared, match, score };
  }).sort((a, b) => b.score - a.score || a.gap - b.gap || a.ref.id.localeCompare(b.ref.id));

  const best = ranked[0];
  const { ref, shared, match, gap } = best;
  const visualMatch = shared.length > 0 || Boolean(match);
  const support = ranked.filter(row => km(ref, row.ref) <= 1);
  const rival = ranked.find(row => km(ref, row.ref) > 2);
  if (rival && (best.score - rival.score < 1.5 || (!nearby && !visualMatch))) return;
  const betweenDays = !nearby && best.days !== 0;
  if (betweenDays && !surrounds(support)) return;
  if ((!nearby || gap > 45) && support.length < 2 && !visualMatch && !best.sameAlbum) return;

  const bracketed = nearby && surrounds(support.filter(row => row.gap <= 25 && km(ref, row.ref) <= 0.3));
  const confidence = bracketed ? "high" : nearby && (gap <= 45 || support.length > 1) ? "medium" : "low";
  const clues = [timeClue(best)];
  if (match) clues.push("画面地标与" + match + "一致");
  if (shared.length) clues.push("画面都包含" + shared.slice(0, 2).map(tag => scenes[tag]).join("、"));
  if (best.sameAlbum) clues.push("同一相册");
  if (betweenDays) clues.push("前后两天的照片都在附近");
  else if (support.length > 1) clues.push("附近有 " + support.length + " 张已定位照片");
  return {
    latitude: ref.latitude, longitude: ref.longitude, confidence, reason: clues.join("，") + "。",
    referenceId: ref.id, referenceCount: support.length,
  };
}
