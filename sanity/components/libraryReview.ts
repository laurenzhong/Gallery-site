export const pickLabels = { pick: "精选", hold: "待定", reject: "淘汰" } as const;
export const aiLabels = { queued: "排队中", processing: "处理中", approved: "已完成", suggested: "待确认", error: "失败", none: "未处理" } as const;
export const colorLabels = {
  red: "红", orange: "橙", yellow: "黄", green: "绿", cyan: "青", blue: "蓝", purple: "紫", pink: "粉", neutral: "黑白灰",
} as const;
export const missingLabels = {
  metadata: "日期或拍摄参数", date: "拍摄日期", camera: "相机", place: "地点标签",
  gps: "地图坐标", alt: "替代文本", tags: "主体标签",
} as const;

export function colorFamily(hex: string) {
  if (!/^#[\da-f]{6}$/i.test(hex)) return;
  const [r, g, b] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
  const max = Math.max(r, g, b), diff = max - Math.min(r, g, b);
  if (diff < 14 || diff / max < 0.13) return "neutral";
  const hue = ((r === max ? (g - b) / diff : g === max ? (b - r) / diff + 2 : (r - g) / diff + 4) * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return "red";
  if (hue < 43) return "orange";
  if (hue < 72) return "yellow";
  if (hue < 158) return "green";
  if (hue < 195) return "cyan";
  if (hue < 255) return "blue";
  if (hue < 303) return "purple";
  return "pink";
}

export type ReviewPhoto = {
  _id: string;
  title?: string;
  sourceFilename?: string;
  imageUrl?: string;
  rating?: number;
  pickStatus?: keyof typeof pickLabels;
  date?: string;
  focalLength?: string;
  camera?: string;
};

export function pickShortcut(key: string) {
  if (/^[0-5]$/.test(key)) return { rating: Number(key) || null };
  switch (key.toLowerCase()) {
    case "p": return { pickStatus: "pick" };
    case "u": return { pickStatus: "hold" };
    case "x": return { pickStatus: "reject" };
  }
}

export function selectionRange<T extends { _id: string }>(rows: T[], anchor: string | undefined, id: string) {
  const i = rows.findIndex(row => row._id === anchor), j = rows.findIndex(row => row._id === id);
  if (j < 0) return [];
  if (i < 0) return [rows[j]];
  return rows.slice(Math.min(i, j), Math.max(i, j) + 1);
}

// 64 adjacent luminance comparisons (dHash) plus a colour check. Local and
// intentionally conservative. Suggestions are never merged or hidden automatically.
type Fingerprint = { edges: Uint8Array; pixels: Uint8ClampedArray };
export function fingerprint(pixels: Uint8ClampedArray): Fingerprint {
  if (pixels.length !== 9 * 8 * 4) throw new Error("需要 9 × 8 像素的缩略图");
  const edges = new Uint8Array(64);
  const brightness = (i: number) => 0.3 * pixels[i] + 0.59 * pixels[i + 1] + 0.11 * pixels[i + 2];
  for (let i = 0; i < 64; i++) {
    const offset = 4 * (i + Math.floor(i / 8));
    edges[i] = brightness(offset) > brightness(offset + 4) ? 1 : 0;
  }
  return { edges, pixels };
}

export function visuallySimilar(a: Fingerprint, b: Fingerprint) {
  let distance = 0, delta = 0;
  for (let i = 0; i < 64; i++) {
    if (a.edges[i] !== b.edges[i] && ++distance > 9) return false;
  }
  for (let i = 0; i < a.pixels.length; i++) {
    if (i % 4 !== 3) delta += Math.abs(a.pixels[i] - b.pixels[i]);
  }
  return delta / (9 * 8 * 3) < 30;
}

export function similarGroups(rows: { id: string; url: string; hash?: Fingerprint }[]) {
  const groups: typeof rows[] = [];
  for (const row of rows) {
    const existing = groups.find(([first]) => first.url === row.url ||
      (first.hash && row.hash && visuallySimilar(first.hash, row.hash)));
    if (existing) existing.push(row);
    else groups.push([row]);
  }
  return groups.filter(group => group.length > 1).map(group => group.map(row => row.id));
}

async function thumbnail(url: string, signal: AbortSignal) {
  const res = await fetch(url + "?w=36&h=32&fit=fill&q=70&fm=jpg", { signal, credentials: "omit" });
  if (!res.ok) throw new Error("缩略图不可用");
  const image = await createImageBitmap(await res.blob());
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持图像比较");
    ctx.drawImage(image, 0, 0, 9, 8);
    return fingerprint(ctx.getImageData(0, 0, 9, 8).data);
  } finally { image.close(); }
}

export async function findSimilar(rows: ReviewPhoto[], signal: AbortSignal, progress: (n: number) => void) {
  const hashes = new Map<string, Fingerprint | undefined>();
  const urls = Array.from(new Set(rows.flatMap(row => row.imageUrl ? [row.imageUrl] : [])));
  let completed = 0;
  for (let i = 0; i < urls.length; i += 4) {
    signal.throwIfAborted();
    await Promise.all(urls.slice(i, i + 4).map(async url => {
      const hash = await thumbnail(url, signal).catch(() => undefined);
      signal.throwIfAborted();
      hashes.set(url, hash);
      progress(++completed);
    }));
  }
  const groups = similarGroups(rows.flatMap(row => row.imageUrl
    ? [{ id: row._id, url: row.imageUrl, hash: hashes.get(row.imageUrl) }] : []));
  return { groups, unreadable: rows.filter(row => !row.imageUrl || !hashes.get(row.imageUrl)).length };
}
