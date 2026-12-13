import { createHash } from "node:crypto";
import sharp from "sharp";
import { balconyHeroImage, type BalconyImages, type CoverMirror } from "../src/lib/imageUrl.ts";
import { galleryImageFile } from "../src/lib/galleryImagePaths.ts";
import type { CmsPageContent, CmsStoryPhoto } from "../src/lib/cmsQueries.ts";
import { cachedGalleryImage } from "./gallery-image-cache.ts";

type Emit = (fileName: string, bytes: Buffer) => void;

export async function buildBalconyImages(page: CmsPageContent, assetBase: string, emit: Emit, warn: (message: string) => void) {
  const assets: BalconyImages = { photos: [] };
  const visible = (p?: CmsStoryPhoto): p is CmsStoryPhoto & { src: string } =>
    Boolean(p?.id && p.title && p.src?.startsWith(assetBase) && !p.isHidden && p.categoryIsVisible !== false);
  const sections = (page.sections ?? []).filter(s => s.isVisible !== false);
  const hero = [page.heroPhoto, ...sections.flatMap(s => s.type === "heroSlot" ? [s.photo] : [])].find(visible);
  const references = page.balconyChapters
    ? page.balconyChapters.filter(c => c.isVisible !== false).flatMap(c =>
        (c.galleries ?? []).filter(g => g.isVisible !== false).flatMap(g => g.photos ?? []))
    : sections.flatMap(s => s.type === "balconyPeriodSlot" ? s.photos ?? [] : []);
  const gallery = new Map(references.filter(visible).map(photo => [photo.src, photo]));
  const photos = new Map(gallery);
  if (hero) photos.set(hero.src, hero);

  async function encode(src: string) {
    const url = new URL(src);
    url.search = new URLSearchParams({ w: "2400", q: "94", fm: "webp", fit: "max" }).toString();
    const read = async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error("Source image HTTP " + response.status);
      return Buffer.from(await response.arrayBuffer());
    };
    const input = await cachedGalleryImage(url.href, () => read().catch(read));
    const meta = await sharp(input).metadata();
    const resize = (width: number) => sharp(input).resize({ width, withoutEnlargement: true });
    async function renditions(widths: number[], format: "avif" | "webp"): Promise<CoverMirror> {
      const candidates = [];
      for (const width of new Set(widths.map(w => Math.min(w, meta.width)))) {
        const pipeline = resize(width);
        const bytes = await cachedGalleryImage(`balcony:${url.href}:${width}:${format}`, () =>
          format === "avif" ? pipeline.avif({ quality: 54, effort: 4 }).toBuffer()
            : pipeline.webp({ quality: 79, effort: 4 }).toBuffer());
        const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
        const file = "assets/cover-" + width + "-" + hash + "." + format;
        emit(file, bytes);
        candidates.push({ url: galleryImageFile(file), width });
      }
      return { src, type: format === "avif" ? "image/avif" : "image/webp", fallback: candidates.at(-1)!.url,
        srcset: candidates.map(c => c.url + " " + c.width + "w").join(", ") };
    }
    if (src === hero?.src) {
      const first = await cachedGalleryImage(`balcony-hero-frame:${url.href}`,
        () => resize(896).avif({ quality: 35, effort: 4 }).toBuffer());
      assets.firstFrame = { src, image: "data:image/avif;base64," + first.toString("base64") };
      assets.hero = await renditions(balconyHeroImage.widths, "avif");
    }
    if (gallery.has(src)) {
      const portrait = meta.height > meta.width;
      const base = await cachedGalleryImage(`balcony-photo-frame:${url.href}`,
        () => resize(portrait ? 320 : 480).avif({ quality: 38, effort: 4 }).toBuffer());
      const placeholder = await cachedGalleryImage(`balcony-placeholder:${url.href}`,
        () => resize(32).webp({ quality: 45 }).toBuffer());
      const photo = await renditions(portrait ? [400, 640, 800, 1200, 1600] : [480, 800, 1200, 1600, 2000, 2400], "webp");
      const hash = createHash("sha256").update(base).digest("hex").slice(0, 12);
      const frameFile = "assets/cover-" + Math.min(meta.width, portrait ? 320 : 480) + "-" + hash + ".avif";
      emit(frameFile, base);
      assets.photos.push({ ...photo, firstFrameUrl: galleryImageFile(frameFile),
        placeholder: "data:image/webp;base64," + placeholder.toString("base64") });
    }
  }
  // Each worker decodes one source at a time, bounding build memory for large galleries.
  const sources = [...photos.keys()].values();
  async function worker() {
    for (const src of sources) {
      try { await encode(src); } catch (error) { warn("Using the image CDN for " + src + ": " + String(error)); }
    }
  }
  await Promise.all([worker(), worker()]);
  assets.photos.sort((a, b) => a.src.localeCompare(b.src));
  return assets;
}
