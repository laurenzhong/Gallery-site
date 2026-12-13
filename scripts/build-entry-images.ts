import { createHash } from "node:crypto"
import sharp from "sharp"
import {
  cmsHomeEntryQuery, cmsHomeEntryModules, cmsHomePrintSections, cmsPublishedPagesQuery, sanityReadQueryUrl,
  type CmsPageContent, type HomeEntry, type HomePrintSection,
} from "../src/lib/cmsQueries.ts"
import { galleryImageFile } from "../src/lib/galleryImagePaths.ts"
import { homeHeroImage, sanityRenditionUrl, type BalconyImages } from "../src/lib/imageUrl.ts"
import { adaptPageContent, homeSectionFrames } from "../src/lib/pageContentAdapter.ts"
import { buildBalconyImages } from "./build-balcony-images.ts"
import { homePrintPreviews, readGallerySource } from "./build-published-prints.ts"
import { cachedGalleryImage } from "./gallery-image-cache.ts"
import type { GalleryImageRelease, ImageMirror } from "./gallery-image-release.ts"

// A detailed photo can exceed 64 KiB at every mobile width. Prefer the
// original lightweight choice, then downsample the smallest usable source.
export function homePreviewSource<T extends { width: number; source: Buffer }>(images: T[], originalWidth: number) {
  const mobile = images.filter(i => i.width >= Math.min(640, originalWidth) && i.width <= 960)
  return mobile.findLast(i => i.source.length <= 64 * 1024) ?? mobile[0]
}

export async function buildEntryImages(
  projectId: string,
  dataset: string,
  pageContentMode: GalleryImageRelease["pageContentMode"],
  emit: (fileName: string, bytes: Buffer) => void,
  keepPublished: (file: string) => boolean,
  homeFormatsPreviouslyPublished?: GalleryImageRelease["entry"]["homeFormats"],
): Promise<GalleryImageRelease["entry"]> {
  const entryQuery = cmsHomeEntryQuery(pageContentMode !== 'stable')
  const queryUrl = sanityReadQueryUrl(projectId, dataset, pageContentMode === 'stable' ? entryQuery
    : `{...(${entryQuery}), "printSections": ${cmsHomePrintSections}, "homePage": ${cmsHomeEntryModules}}`.replace(/\s+/g, ' '))
  const assetBase = 'https://cdn.sanity.io/images/' + projectId + '/' + dataset + '/'
  let coverFrame: { src: string; image: string } | undefined
  const mirrorCover = async (hero: { src: string; width: number } | null | undefined, spec: Pick<typeof homeHeroImage, "widths" | "quality">, format: "webp" | "pjpg" = "webp", optionalWidth?: number) => {
    if (!hero?.src?.startsWith(assetBase) || !(hero.width > 0)) return
    const widths = [...new Set(spec.widths.map(width => Math.min(width, hero.width)))]
    const type = format === 'pjpg' ? 'image/jpeg' : 'image/webp'
    const download = async (width: number) => {
      const url = new URL(sanityRenditionUrl(hero.src, width, spec.quality))
      url.searchParams.delete('auto')
      url.searchParams.set('fm', format)
      const source = await cachedGalleryImage(url.href, () => readGallerySource(url, async response => {
        if (response.headers.get('content-type') !== type) {
          await response.body?.cancel()
          throw new Error('Unexpected cover rendition type at ' + width + 'w')
        }
        return Buffer.from(await response.arrayBuffer())
      }, { Accept: type }, 30000))
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 12)
      return { width, source, fileName: 'assets/cover-' + width + '-' + hash + (format === 'pjpg' ? '.jpg' : '.webp') }
    }
    const extra = optionalWidth && optionalWidth < hero.width && !widths.includes(optionalWidth)
      ? download(optionalWidth).catch(error => {
        console.warn('Skipping optional homepage cover rendition ' + optionalWidth + 'w: ' + String(error))
        return undefined
      })
      : undefined
    const images = []
    for (let start = 0; start < widths.length; start += 3) {
      images.push(...await Promise.all(widths.slice(start, start + 3).map(download)))
    }
    const added = await extra
    if (added) {
      images.push(added)
      images.sort((a, b) => a.width - b.width)
    }
    for (const { source, fileName } of images) emit(fileName, source)
    if (format === "webp") {
      const frame = homePreviewSource(images, hero.width)
      if (frame) {
        // The CDN supplies the full responsive cover. Embed only a smaller
        // first frame so it can paint while that request is in flight.
        const width = Math.min(384, Math.floor(frame.width / 2))
        if (width > 0) {
          const preview = await cachedGalleryImage(`home-cover-frame:${frame.fileName}`,
            () => sharp(frame.source).resize({ width }).webp({ quality: 76 }).toBuffer())
          if (preview.length < frame.source.length) coverFrame = { src: hero.src, image: preview.toString("base64") }
        }
      }
    }
    const urls = images.map(({ fileName }) => galleryImageFile(fileName))
    return { src: hero.src, type, srcset: images.map((image, index) => urls[index] + ' ' + image.width + 'w').join(', '),
      fallback: urls.at(-1)! }
  }
  const { result } = await readGallerySource(queryUrl, response => response.json(), undefined, 20000) as {
    result: HomeEntry & { printSections?: HomePrintSection[], homePage?: CmsPageContent }
  }
  const printSections = result?.printSections ?? []
  if (result?.homePage) {
    const sections = adaptPageContent(result.homePage, []).sections ?? []
    printSections.push({ square: false, assets: homeSectionFrames(sections), previewOnly: true })
  }
  const mirror: ImageMirror | undefined = await mirrorCover(result?.hero, homeHeroImage)
  const desktopMirror: ImageMirror | undefined = await mirrorCover(
    result?.hero, { widths: homeHeroImage.widths.filter(w => w >= 960), quality: 79 }, 'pjpg', 1600)
  let balconyImages: BalconyImages = { photos: [] }
  if (pageContentMode !== 'stable') {
    const url = sanityReadQueryUrl(projectId, dataset, cmsPublishedPagesQuery)
    const { result } = await readGallerySource(url, response => response.json(), undefined, 20000) as {
      result: { pages: CmsPageContent[] }
    }
    const page = result.pages.find(p => p.pageKey === 'photobalcony')
    if (page) balconyImages = await buildBalconyImages(page, assetBase, emit, message => console.warn(message))
  }
  const { previews: printPreviews, formats: homeFormats } = await homePrintPreviews(
    printSections, assetBase, emit, keepPublished, homeFormatsPreviouslyPublished)
  return { mirror, desktopMirror, coverFrame, printPreviews, homeFormats, balconyImages }
}
