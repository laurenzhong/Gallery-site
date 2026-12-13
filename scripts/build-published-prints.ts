import { copyFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { cmsHomeEntryModules, cmsPublicAssetUrlsQuery, sanityReadQueryUrl } from "../src/lib/cmsQueries.ts";
import { adaptPageContent } from "../src/lib/pageContentAdapter.ts";
import { homeGalleryJpegWidths, homePrintPath, printDirectory, printPath, printWidths, type ArchiveGridWebps, type HomePrint, type PrintFormat } from "../src/lib/publishedPrints.ts";
import type { CmsPageContent, HomePrintSection } from "../src/lib/cmsQueries.ts";
import { avifPrintPath } from "../src/lib/galleryImagePaths.ts";
import { cachedGalleryImage } from "./gallery-image-cache.ts";

const cache = "node_modules/.cache/gallery";
const archiveGridPilotAssets = new Set([
  "c9c9d112e60bc8e23fc684117fb6ba31b9cf509d-3984x2656.jpg",
  "5e92adcdfd6bccd5fab535e4967df16a03b31222-3984x2656.jpg",
]);
const archiveGridWidths = [768, 1120];

type Prepared = Record<string, number[]>;
type PreparedPrints = { prints: Prepared; homeGalleryJpegs: Prepared; archiveGridWebps: ArchiveGridWebps };

export async function readGallerySource<T>(url: URL | string, read: (response: Response) => Promise<T>, headers?: Record<string, string>, timeout = 30000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
      if (!response.ok) {
        await response.body?.cancel();
        throw Error("HTTP " + response.status);
      }
      return await read(response);
    } catch (error) {
      if (attempt >= 1) throw error;
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
}

function homeGalleryWidths(page: CmsPageContent | null, base: string) {
  const byAsset = new Map<string, Set<number>>();
  if (!page) return byAsset;
  const sections = adaptPageContent(page, []).sections ?? [];
  const add = (src: string, sizes: readonly number[]) => {
    if (!src.startsWith(base)) return;
    const asset = src.slice(base.length).split("?")[0];
    const widths = byAsset.get(asset) ?? new Set<number>();
    for (const width of sizes) widths.add(width);
    byAsset.set(asset, widths);
  };
  for (const section of sections) {
    if (section.kind === "gallery" && section.slotKey === "city" && section.presentation === "landscapeCarousel") {
      for (const photo of section.photos) add(photo.src, homeGalleryJpegWidths.city);
    }
    if (section.kind === "banner" && section.slotKey === "harbor") {
      add(section.photo.src, homeGalleryJpegWidths.harbor);
    }
  }
  return byAsset;
}

async function printInput(base: string, asset: string) {
  const url = new URL(base + asset);
  url.search = "w=2340&q=96&fm=webp&fit=max";
  return readGallerySource(url, async response => {
    if (!response.headers.get("content-type")?.startsWith("image/")) throw Error("Unexpected photo format");
    return Buffer.from(await response.arrayBuffer());
  });
}

async function writePrint(input: Buffer, asset: string, width: number, format?: PrintFormat) {
  const image = sharp(input).resize({ width, withoutEnlargement: true });
  const file = join(cache, printPath(asset, width, format));
  const output = file.endsWith(".jpg") ? image.jpeg({ quality: 90, progressive: true }) : image.webp({ quality: 84 });
  const temp = file + "." + randomUUID() + ".part";
  await output.toFile(temp);
  await rename(temp, file);
}

async function hasPrint(asset: string, width: number, format?: PrintFormat) {
  return Boolean(await stat(join(cache, printPath(asset, width, format))).then(file => file.size).catch(() => 0));
}

async function writeArchiveGridWebp(input: Buffer, asset: string, width: number) {
  const bytes = await sharp(input).resize({ width, withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const path = `${printDirectory}/${asset}/${width}.${hash}.webp`;
  const file = join(cache, path);
  const temp = file + "." + randomUUID() + ".part";
  await writeFile(temp, bytes);
  await rename(temp, file);
  return { width, path };
}

export async function preparePrints(project: string, dataset: string): Promise<PreparedPrints> {
  const base = `https://cdn.sanity.io/images/${project}/${dataset}/`;
  const ready: Prepared = {};
  const homeGalleryJpegs: Prepared = {};
  const archiveGridWebps: ArchiveGridWebps = {};
  let galleryWidths = new Map<string, Set<number>>();
  const [catalogue, page] = await Promise.allSettled([
    readGallerySource(sanityReadQueryUrl(project, dataset, cmsPublicAssetUrlsQuery), res => res.json()),
    readGallerySource(sanityReadQueryUrl(project, dataset, cmsHomeEntryModules), res => res.json(), undefined, 12000),
  ]);
  if (catalogue.status === "rejected") throw catalogue.reason;
  const { result } = catalogue.value as { result: (string | null)[] };
  const assets = result.filter(src => src?.startsWith(base)).map(src => src!.slice(base.length))
    .filter(key => /^[a-f0-9]+-\d+x\d+\.(jpe?g|png|webp)$/i.test(key));
  try {
    if (page.status === "rejected") throw page.reason;
    galleryWidths = homeGalleryWidths((page.value as { result: CmsPageContent | null }).result, base);
  } catch (error) {
    console.warn("Homepage JPEG sizes unavailable; using the existing responsive images.", String(error));
  }
  const pending = assets.values();
  async function worker() {
    for (const asset of pending) {
      try {
        const directory = join(cache, printDirectory, asset);
        const marker = join(directory, "widths.json");
        let widths: number[] | null = await readFile(marker, "utf8").then(JSON.parse).catch(() => null);
        let input: Buffer | undefined;
        if (!widths?.length || !(await Promise.all(widths.map(w => hasPrint(asset, w)))).every(Boolean)) {
          input = await printInput(base, asset);
          const meta = await sharp(input).metadata();
          // Keep transparency and animated media on their native delivery path.
          if (!meta.width || meta.hasAlpha || (meta.pages ?? 1) > 1) continue;
          widths = [...new Set(printWidths.map(w => Math.min(w, meta.width)))];
          await mkdir(directory, { recursive: true });
          for (const width of widths) await writePrint(input, asset, width);
          const tempMarker = marker + "." + randomUUID();
          await writeFile(tempMarker, JSON.stringify(widths));
          await rename(tempMarker, marker);
        }
        ready[asset] = widths;
        for (const width of galleryWidths.get(asset) ?? []) {
          if (width > widths.at(-1)!) continue;
          try {
            if (!await hasPrint(asset, width, "jpg")) await writePrint(input ??= await printInput(base, asset), asset, width, "jpg");
            (homeGalleryJpegs[asset] ??= []).push(width);
          } catch (error) {
            console.warn(`Using existing homepage sizes for ${asset} at ${width}w`, String(error));
          }
        }
        if (archiveGridPilotAssets.has(asset)) {
          try {
            input ??= await printInput(base, asset);
            for (const width of archiveGridWidths.filter(width => width <= widths.at(-1)!)) {
              const variant = await writeArchiveGridWebp(input, asset, width);
              (archiveGridWebps[asset] ??= []).push(variant);
            }
          } catch (error) {
            console.warn(`Using existing Archive sizes for ${asset}`, String(error));
          }
        }
      } catch (error) {
        console.warn("Using gallery proxy for", asset, String(error));
      }
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  console.log(`Prepared static photographs: ${Object.keys(ready).length}/${assets.length}`);
  return { prints: ready, homeGalleryJpegs, archiveGridWebps };
}

export async function copyPrints({ prints, homeGalleryJpegs, archiveGridWebps }: PreparedPrints, destination: string) {
  for (const [asset, widths] of Object.entries(prints)) {
    await mkdir(join(destination, printDirectory, asset), { recursive: true });
    const files = new Set(widths.map(width => printPath(asset, width)));
    for (const width of homeGalleryJpegs[asset] ?? []) files.add(printPath(asset, width, "jpg"));
    for (const variant of archiveGridWebps[asset] ?? []) files.add(variant.path);
    await Promise.all([...files].map(file => copyFile(join(cache, file), join(destination, file))));
  }
}

async function originalHomeAvif(src: string, asset: string, width: number) {
  const file = join(cache, printDirectory, asset, `sanity-q96-avif70-${width}.avif`);
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  const url = new URL(src);
  url.search = `w=${width}&q=96&fm=jpg&fit=max`;
  const source = await readGallerySource(url, async response => {
    if (!response.headers.get("content-type")?.startsWith("image/jpeg")) {
      await response.body?.cancel();
      throw Error("JPEG unavailable");
    }
    return Buffer.from(await response.arrayBuffer());
  }, { Accept: "image/jpeg" }, 15000);
  if ((await sharp(source).metadata()).width !== width) throw Error("Unexpected rendition width");
  const bytes = await sharp(source).avif({ quality: 70, effort: 3 }).toBuffer();
  const temp = file + "." + randomUUID();
  await writeFile(temp, bytes);
  await rename(temp, file);
  return bytes;
}

export async function homePrintPreviews(sections: HomePrintSection[], base: string,
  emit: (fileName: string, bytes: Buffer) => void, keepPublished: (file: string) => boolean,
  previouslyPublished: Record<string, HomePrint[]> = {}) {
  const previews: Record<string, string> = {};
  const formats: Record<string, HomePrint[]> = {};
  // The cover has its own preview. Keep detailed placeholders for the first
  // group and each section's lead image, and use smaller ones deeper in a group.
  const leadPreviews = new Set(sections.flatMap((section, index) => {
    const assets = (section.assets ?? []).filter(Boolean);
    return section.previewOnly ? assets : assets.slice(0, index === 0 ? 3 : 1);
  }));
  for (const section of sections) {
    for (const src of section.assets ?? []) {
      if (!src?.startsWith(base)) continue;
      const asset = src.slice(base.length);
      if (!/^[a-f0-9]+-\d+x\d+\.(jpe?g|png|webp)$/i.test(asset) || previews[asset]) continue;
      try {
        const widths: number[] = JSON.parse(await readFile(join(cache, printDirectory, asset, "widths.json"), "utf8"));
        const inputWidth = widths.find(w => w >= 480) ?? widths.at(-1)!;
        const image = sharp(join(cache, printPath(asset, inputWidth)));
        const frameWidth = leadPreviews.has(src) ? 180 : 48;
        const frame = image.resize({ width: frameWidth, withoutEnlargement: true });
        previews[asset] = (await cachedGalleryImage(`home-preview:${asset}:${inputWidth}:${frameWidth}`,
          () => frame.avif({ quality: 32, effort: 4 }).toBuffer())).toString("base64");
        if (section.previewOnly) continue;
        const full = join(cache, printPath(asset, widths.at(-1)!));
        // 640 is skipped: browsers choose 480 or 960 from the same srcset and the
        // extra rendition cost build time without changing the selected pixel size.
        const sizes = [...new Set([240, 480, 960, 1400, 1920, 2340].map(w => Math.min(w, widths.at(-1)!)))];
        const renditionWidth = (rendition: HomePrint) => typeof rendition === "number" ? rendition : rendition.width;
        formats[asset] = (previouslyPublished[asset] ?? []).filter(rendition =>
          sizes.includes(renditionWidth(rendition)) && keepPublished(homePrintPath(asset, rendition)));
        const reusedWidths = new Set(formats[asset].map(renditionWidth));
        const missing = sizes.filter(width => !reusedWidths.has(width));
        for (let start = 0; start < missing.length; start += 3) {
          // A missing small rendition must not disable comparison at desktop widths.
          const variants = await Promise.all(missing.slice(start, start + 3).map(async width => ({
            width, original: await originalHomeAvif(src, asset, width).catch(() => null),
          })));
          for (const { width, original } of variants) {
            const bytes = original ?? await cachedGalleryImage(`home-print-fallback:${asset}:${width}`,
              () => sharp(full).resize({ width }).avif({ quality: 70, effort: 3 }).toBuffer());
            const rendition: HomePrint = { width, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 12) };
            emit(homePrintPath(asset, rendition), bytes);
            formats[asset].push(rendition);
          }
        }
        formats[asset].sort((a, b) => renditionWidth(a) - renditionWidth(b));
      } catch { /* A missing build copy continues through the public image proxy. */ }
    }
  }
  return { previews, formats };
}

// Covers need one AVIF for every fallback width, including the actual
// last width of a smaller original. Avoid duplicate terminal encodings.
export function avifWidths(maximum: number) {
  const archive = [480, 640, 960, 1400].filter(w => w <= maximum);
  const detail = [1200, 1400, 1600, 1920].filter(w => w <= maximum);
  if (maximum > 0 && maximum < 1920 && !archive.includes(maximum) && !detail.includes(maximum)) {
    (maximum < 1200 ? archive : detail).push(maximum);
  }
  return { archive, detail };
}

export async function buildPrintAvifs(prints: Prepared, base: string, destination: string, keepPublished: (file: string) => boolean) {
  const archiveAvifs: Prepared = {};
  const printAvifs: Prepared = {};
  const pending = Object.entries(prints).values();
  async function worker() {
    for (const [asset, available] of pending) {
      const { archive, detail } = avifWidths(available.at(-1) ?? 0);
      for (const { widths, quality, index } of [
        { widths: archive, quality: 70, index: archiveAvifs },
        { widths: detail, quality: 75, index: printAvifs },
      ]) {
        for (const width of widths) {
          const relative = quality === 70 ? printPath(asset, width, "avif") : avifPrintPath(asset, width);
          if (keepPublished(relative)) {
            (index[asset] ??= []).push(width);
            continue;
          }
          const archiveCache = join(cache, printDirectory, asset, `archive-${width}-q70.avif`);
          const effort = quality === 70 ? 3 : width >= 1400 ? 2 : 4;
          try {
            const previous = quality === 70 ? await readFile(archiveCache).catch(() => undefined) : undefined;
            const bytes = previous ?? await cachedGalleryImage(`print:${asset}:${width}:${quality}:${effort}`, async () => {
              const url = new URL(base + asset);
              url.search = `w=${width}&q=96&fm=jpg&fit=max`;
              const source = await readGallerySource(url, async response => {
                const bytes = Buffer.from(await response.arrayBuffer());
                const meta = await sharp(bytes).metadata();
                if (meta.format !== "jpeg" || meta.width !== width) throw Error("Unexpected AVIF source format or width");
                return bytes;
              }, { Accept: "image/jpeg" }, 15000);
              return sharp(source).avif({ quality, effort }).toBuffer();
            });
            await writeFile(join(destination, relative), bytes);
            (index[asset] ??= []).push(width);
          } catch (error) {
            console.warn(`Using responsive Sanity delivery for ${relative}`, String(error));
          }
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return { archiveAvifs, printAvifs };
}
