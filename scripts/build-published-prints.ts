import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { cmsPublicAssetUrlsQuery, sanityReadQueryUrl } from "../src/lib/cmsQueries.ts";
import { homePrintPath, printDirectory, printPath, printWidths, type HomePrint } from "../src/lib/publishedPrints.ts";
import type { HomePrintSection } from "../src/lib/cmsQueries.ts";

const cache = "node_modules/.cache/gallery";
const clientIndex = "node_modules/.tmp/published-prints.json";

type Prepared = Record<string, number[]>;

async function readSource<T>(url: URL | string, read: (response: Response) => Promise<T>, headers?: Record<string, string>, timeout = 30000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
      if (!response.ok) throw Error("HTTP " + response.status);
      return await read(response);
    } catch (error) {
      if (attempt >= 1) throw error;
    }
  }
}

export async function preparePrints(project: string, dataset: string, ssr: boolean): Promise<Prepared> {
  if (ssr) return JSON.parse(await readFile(clientIndex, "utf8"));
  const base = `https://cdn.sanity.io/images/${project}/${dataset}/`;
  const ready: Prepared = {};
  let assets: string[] = [];
  try {
    const { result } = await readSource(sanityReadQueryUrl(project, dataset, cmsPublicAssetUrlsQuery), res => res.json()) as { result: string[] };
    assets = result.filter(src => src.startsWith(base)).map(src => src.slice(base.length))
      .filter(key => /^[a-f0-9]+-\d+x\d+\.(jpe?g|png|webp)$/i.test(key));
  } catch (error) {
    console.warn("Published image catalogue unavailable; using the gallery image proxy.", String(error));
  }
  const pending = assets.values();
  async function worker() {
    for (const asset of pending) {
      try {
        const directory = join(cache, printDirectory, asset);
        const marker = join(directory, "widths.json");
        const cached: number[] | null = await readFile(marker, "utf8").then(JSON.parse).catch(() => null);
        if (cached && (await Promise.all(cached.map(w => stat(join(cache, printPath(asset, w))).catch(() => null)))).every(file => file?.size)) {
          ready[asset] = cached;
          continue;
        }
        const url = new URL(base + asset);
        url.search = "w=2340&q=96&fm=webp&fit=max";
        const input = await readSource(url, async response => {
          if (!response.headers.get("content-type")?.startsWith("image/")) throw Error("Unexpected photo format");
          return Buffer.from(await response.arrayBuffer());
        });
        const meta = await sharp(input).metadata();
        // Keep transparency and animated media on their native delivery path.
        if (!meta.width || meta.hasAlpha || (meta.pages ?? 1) > 1) continue;
        const widths = [...new Set(printWidths.map(w => Math.min(w, meta.width)))];
        await mkdir(directory, { recursive: true });
        for (const width of widths) {
          const image = sharp(input).resize({ width, withoutEnlargement: true });
          const output = width >= 960 ? image.jpeg({ quality: 90, progressive: true }) : image.webp({ quality: 84 });
          const path = join(cache, printPath(asset, width));
          const temp = path + "." + randomUUID() + ".part";
          await output.toFile(temp);
          await rename(temp, path);
        }
        const tempMarker = marker + "." + randomUUID();
        await writeFile(tempMarker, JSON.stringify(widths));
        await rename(tempMarker, marker);
        ready[asset] = widths;
      } catch (error) {
        console.warn("Using gallery proxy for", asset, String(error));
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  await mkdir("node_modules/.tmp", { recursive: true });
  await writeFile(clientIndex, JSON.stringify(ready));
  console.log(`Prepared static photographs: ${Object.keys(ready).length}/${assets.length}`);
  return ready;
}

export async function copyPrints(prints: Prepared, destination: string) {
  for (const [asset, widths] of Object.entries(prints)) {
    await mkdir(join(destination, printDirectory, asset), { recursive: true });
    await Promise.all(widths.map(width => {
      const path = printPath(asset, width);
      return copyFile(join(cache, path), join(destination, path));
    }));
  }
}

async function originalHomeAvif(src: string, asset: string, width: number) {
  const file = join(cache, printDirectory, asset, `sanity-q82-${width}.avif`);
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  const url = new URL(src);
  url.search = `w=${width}&q=82&auto=format&fit=max`;
  const bytes = await readSource(url, async response => {
    if (response.headers.get("content-type")?.split(";")[0] !== "image/avif") {
      await response.body?.cancel();
      throw Error("AVIF unavailable");
    }
    const image = Buffer.from(await response.arrayBuffer());
    if ((await sharp(image).metadata()).width !== width) throw Error("Unexpected rendition width");
    return image;
  }, { Accept: "image/avif" }, 15000);
  const temp = file + "." + randomUUID();
  await writeFile(temp, bytes);
  await rename(temp, file);
  return bytes;
}

export async function homePrintPreviews(sections: HomePrintSection[], base: string,
  emit: (fileName: string, bytes: Buffer) => void) {
  const previews: Record<string, string> = {};
  const formats: Record<string, HomePrint[]> = {};
  for (const section of sections) {
    for (const src of section.assets ?? []) {
      if (!src?.startsWith(base)) continue;
      const asset = src.slice(base.length);
      if (!/^[a-f0-9]+-\d+x\d+\.(jpe?g|png|webp)$/i.test(asset) || previews[asset]) continue;
      try {
        const widths: number[] = JSON.parse(await readFile(join(cache, printDirectory, asset, "widths.json"), "utf8"));
        const inputWidth = widths.find(w => w >= 480) ?? widths.at(-1)!;
        const image = sharp(join(cache, printPath(asset, inputWidth)));
        const frame = image.resize({ width: 180, withoutEnlargement: true });
        previews[asset] = (await frame.avif({ quality: 32, effort: 4 }).toBuffer()).toString("base64");
        if (section.previewOnly) continue;
        if (section.banner) {
          const displayWidths = widths.filter(width => width >= 480);
          const optimized = [];
          for (const width of displayWidths) {
            const input = await readFile(join(cache, printPath(asset, width)));
            const bytes = await sharp(input).avif({ quality: 68, effort: 5 }).toBuffer();
            const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
            const rendition = { width, hash, origin: true as const };
            optimized.push({ rendition, bytes, smaller: bytes.length <= input.length });
          }
          if (optimized.length && optimized.every(image => image.smaller)) {
            formats[asset] = optimized.map(({ rendition, bytes }) => {
              emit(homePrintPath(asset, rendition), bytes);
              return rendition;
            });
          }
          continue;
        }
        const full = join(cache, printPath(asset, widths.at(-1)!));
        const sizes = [...new Set([240, 480, 640, 960, 1400, 1920, 2340].map(w => Math.min(w, widths.at(-1)!)))];
        formats[asset] = [];
        for (let start = 0; start < sizes.length; start += 3) {
          // A missing small rendition must not disable comparison at desktop widths.
          const variants = await Promise.all(sizes.slice(start, start + 3).map(async width => ({
            width, original: await originalHomeAvif(src, asset, width).catch(() => null),
          })));
          for (const { width, original } of variants) {
            let bytes = await sharp(full).resize({ width }).avif({ quality: 63, effort: 2 }).toBuffer();
            let rendition: HomePrint = width;
            if (original && original.length < bytes.length) {
              bytes = original;
              rendition = { width, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 12) };
            }
            emit(homePrintPath(asset, rendition), bytes);
            formats[asset].push(rendition);
          }
        }
      } catch { /* A missing build copy continues through the public image proxy. */ }
    }
  }
  return { previews, formats };
}
