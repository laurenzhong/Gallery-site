import { createHash } from "node:crypto"
import sharp from "sharp"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { defineConfig, loadEnv, type Connect, type Plugin, type Rollup, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { build as bundleScript } from 'esbuild'
import { buildBalconyImages } from './scripts/build-balcony-images.ts'
import { copyPrints, homePrintPreviews, preparePrints } from './scripts/build-published-prints.ts'
import { writeGalleryImageManifest } from './scripts/gallery-image-manifest.ts'
import { cmsHomePublicationQuery, cmsHomePrintSections, type HomePrintSection } from './src/lib/cmsQueries.ts'
import archiveSnapshot from "./src/data/yearArchive.json" with { type: "json" }
import { Agent } from 'node:https'
import { balconyHeroImage, homeHeroImage, galleryAssetBase, galleryMediaBase, sanityRenditionUrl } from './src/lib/imageUrl.ts'
import { bundledAboutPortrait } from './src/lib/aboutPortrait.ts'
import { deliveryPrefixes, photoCdnBase, photoDeliveryUrl, retryCdnPhoto } from './src/lib/photoDelivery.ts'
import { aboutContentCacheKey, cmsAboutQuery, cmsHomeEntryQuery, cmsHomeEntryModules, cmsJournalQuery, cmsCatalogQuery, cmsPublishedPagesQuery, cmsPhotosQuery, cmsSiteSettingsQuery, galleryReadQueryUrl, sanityReadQueryUrl } from './src/lib/cmsQueries.ts'
import { adaptPageContent, homeSectionFrames } from './src/lib/pageContentAdapter.ts'

// Match the public /privacy URL used by Vercel when running Vite locally.
const privacyEntry: Connect.NextHandleFunction = (req, _res, next) => {
  if (req.url?.split('?')[0] === '/privacy') req.url = req.url.replace('/privacy', '/privacy/index.html')
  next()
}

function dropWoffFallback(): Plugin {
  return {
    name: 'drop-woff-fallback',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const woffUrl = /url\([^)]*\.woff(?:[?#][^)]*)?\)\s*format\(['"]woff['"]\)\s*,?\s*/gi
      const woffAssets = new Set<string>()
      for (const file of Object.values(bundle)) {
        if (file.type === 'asset' && typeof file.source === 'string' && file.fileName.endsWith('.css')) {
          const before = file.source.length
          file.source = file.source.replace(woffUrl, (match) => {
            const urlMatch = match.match(/url\(([^)]*)\)/)
            if (urlMatch) woffAssets.add(urlMatch[1].replace(/^["']|["']$/g, ''))
            return ''
          })
          if (file.source.length !== before) {
            file.source = file.source.replace(/,(\s*})/g, '$1').replace(/;\s*}/g, '}')
          }
        }
      }
      for (const fileName of Object.keys(bundle)) {
        const baseName = fileName.split('?')[0].split('#')[0]
        if (baseName.endsWith('.woff') && !baseName.endsWith('.woff2')) {
          for (const ref of woffAssets) {
            if (fileName === ref || fileName.endsWith(ref) || ref.endsWith(fileName)) {
              delete bundle[fileName]
              break
            }
          }
        }
      }
    },
  }
}

function fontPreloadPlugin(): Plugin {
  return {
    name: 'font-preload',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const font = Object.keys(bundle).find((name) => name.startsWith('assets/poppins-latin-400-normal-') && name.endsWith('.woff2'))
      const html = bundle['index.html']
      if (!font || html?.type !== 'asset' || typeof html.source !== 'string') return
      html.source = html.source.replace('</head>', `  <link rel="preload" as="font" type="font/woff2" href="/${font}" crossorigin>\n  </head>`)
    },
  }
}

// Start route-specific JS and CSS alongside the shell on direct navigation.
function routeAssetPreloadPlugin(mapCatalogUrl: string | undefined): Plugin {
  return {
    name: 'route-asset-preload',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = bundle['index.html']
      if (html?.type !== 'asset' || typeof html.source !== 'string') return
      const chunks = Object.values(bundle).filter(file => file.type === 'chunk')
      function assetsFor(entry: Rollup.OutputChunk | undefined, dependencyStylesFirst = false) {
        const files = new Set<string>()
        function visit(chunk: Rollup.OutputChunk) {
          if (files.has(chunk.fileName)) return
          files.add(chunk.fileName)
          const styles = chunk.viteMetadata?.importedCss
          if (!dependencyStylesFirst) styles?.forEach(css => files.add(css))
          for (const name of chunk.imports) {
            const dependency = bundle[name]
            if (dependency?.type === 'chunk') visit(dependency)
          }
          if (dependencyStylesFirst) styles?.forEach(css => files.add(css))
        }
        if (entry) visit(entry)
        return files
      }
      const shell = assetsFor(chunks.find(chunk => chunk.isEntry && chunk.facadeModuleId?.endsWith('/index.html')))
      const routes = Object.fromEntries([['/journal', 'Journal'], ['/map', 'MapHubDemo'], ['/map/route', 'TrailRouteExperiment'], ['/archive', 'YearArchiveExperiment'], ['/photobalcony', 'BalconyView']].map(([path, name]) => {
        const assets = assetsFor(chunks.find(chunk => chunk.facadeModuleId?.endsWith(`/${name}.tsx`)), path === '/map')
        return [path, [...assets].filter(file => !shell.has(file))]
      }))
      // The public atlas has a static document. Let the HTML preload scanner
      // discover its files without running the bootstrap for every gallery page.
      const atlasLinks = routes['/map'].map(file => file.endsWith('.css')
        ? '<link rel="stylesheet" crossorigin href="/' + file + '">'
        : '<link rel="modulepreload" crossorigin href="/' + file + '">')
      const geography = Object.values(bundle).find(file => file.type === 'asset' && file.names.includes('east-asia.svg'))
      if (geography) atlasLinks.push('<link id="atlas-geography-preload" rel="preload" as="image" fetchpriority="high" href="/' + geography.fileName + '">')
      if (mapCatalogUrl) {
        atlasLinks.push('<link rel="preload" as="fetch" crossorigin href="' + mapCatalogUrl.replaceAll('&', '&amp;') + '">')
      }
      const atlasHtml = String(html.source)
        .replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, '')
        .replace('<head>', '<head><link rel="preconnect" href="https://tile.openstreetmap.de">')
        .replace('</head>', () => atlasLinks.join('') + '</head>')
        .replace(/<title>[^<]*<\/title>/, '<title>Map | Queenstown.top</title><link rel="canonical" href="/map">')
        .replace('<meta property="og:title" content="Queenstown.top | Photography"', '<meta property="og:title" content="Map | Queenstown.top"')
        .replace('<div id="root"', '<div data-atlas-entry id="root"')
      this.emitFile({ type: 'asset', fileName: 'atlas-entry.html', source: atlasHtml })
      html.source = html.source.replace('<head>', `<head><script>
        for (const asset of (${JSON.stringify(routes)}[location.pathname.replace(/\\/$/, '')] || [])) {
          const link = document.createElement('link');
          if (asset.endsWith('.css')) { link.rel = 'preload'; link.as = 'style'; }
          else { link.rel = 'modulepreload'; }
          link.crossOrigin = 'anonymous';
          link.href = '/' + asset;
          document.head.append(link);
        }
      </script>`)
    },
  }
}

function cmsPreloadPlugin(projectId: string | undefined, dataset: string, pageContentMode: string | undefined, useImageCdn: boolean, useDesktopCoverCdn: boolean): Plugin {
  const publicMediaBase = photoDeliveryUrl(galleryMediaBase, useImageCdn)
  const aboutPortrait = bundledAboutPortrait(useImageCdn)
  return {
    name: 'cms-preload',
    async generateBundle() {
      if (!projectId) return
      const entryQuery = cmsHomeEntryQuery(pageContentMode !== 'stable')
      const queryUrl = sanityReadQueryUrl(projectId, dataset, pageContentMode === 'stable' ? entryQuery
        : `{...(${entryQuery}), "printSections": ${cmsHomePrintSections}, "homePage": ${cmsHomeEntryModules}}`.replace(/\s+/g, ' '))
      const assetBase = 'https://cdn.sanity.io/images/' + projectId + '/' + dataset + '/'
      let coverFrame: { src: string; image: string } | undefined
      let desktopOptimized: import("./src/lib/imageUrl.ts").CoverMirror | undefined
      const mirrorCover = async (hero: { src: string; width: number } | null | undefined, spec: Pick<typeof homeHeroImage, "widths" | "quality">, format: "webp" | "pjpg" = "webp") => {
        if (!hero?.src?.startsWith(assetBase) || !(hero.width > 0)) return
        const widths = [...new Set(spec.widths.map(width => Math.min(width, hero.width)))]
        const type = format === 'pjpg' ? 'image/jpeg' : 'image/webp'
        const download = async (width: number) => {
          const url = new URL(sanityRenditionUrl(hero.src, width, spec.quality))
          url.searchParams.delete('auto')
          url.searchParams.set('fm', format)
          const response = await fetch(url, { headers: { Accept: type }, signal: AbortSignal.timeout(45000) })
          if (!response.ok || response.headers.get('content-type') !== type) throw new Error('Cover rendition ' + width + ': ' + response.status + ' ' + response.headers.get('content-type'))
          const source = Buffer.from(await response.arrayBuffer())
          const hash = createHash('sha256').update(source).digest('hex').slice(0, 12)
          return { width, source, fileName: 'assets/cover-' + width + '-' + hash + (format === 'pjpg' ? '.jpg' : '.webp') }
        }
        const images = []
        for (let start = 0; start < widths.length; start += 3) {
          images.push(...await Promise.all(widths.slice(start, start + 3).map(width => download(width).catch(() => download(width)))))
        }
        for (const { source, fileName } of images) this.emitFile({ type: 'asset', fileName, source })
        if (format === "pjpg") {
          const optimized = [];
          for (const { width, source } of images) {
            const bytes = await sharp(source).avif({ quality: 68, effort: 5 }).toBuffer()
            const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
            optimized.push({ width, bytes, path: `/assets/cover-${width}-${hash}.avif`, smaller: bytes.length <= source.length * 0.95 })
          }
          if (optimized.length && optimized.every(image => image.smaller)) {
            for (const { path, bytes } of optimized) this.emitFile({ type: 'asset', fileName: path.slice(1), source: bytes })
            desktopOptimized = { src: hero.src, type: 'image/avif',
              srcset: optimized.map(image => `${image.path} ${image.width}w`).join(', '), fallback: optimized.at(-1)!.path }
          }
        }
        if (format === "webp") {
          const frame = images.findLast(i => i.width >= Math.min(640, hero.width) && i.width <= 960 && i.source.length <= 64 * 1024)
          if (frame) {
            // The CDN supplies the full responsive cover. Embed only a smaller
            // first frame so it can paint while that request is in flight.
            const width = Math.min(384, Math.floor(frame.width / 2))
            if (width > 0) {
              const preview = await sharp(frame.source).resize({ width }).webp({ quality: 76 }).toBuffer()
              if (preview.length < frame.source.length) coverFrame = { src: hero.src, image: preview.toString("base64") }
            }
          }
        }
        const urls = await Promise.all(images.map(async ({ fileName, source }) => {
          const path = '/' + fileName
          const url = photoDeliveryUrl(path, true)
          if (useImageCdn) return url
          if (format !== 'pjpg' || !useDesktopCoverCdn) return path
          // A new CMS cover can be published before its matching CDN files are uploaded.
          const signal = AbortSignal.timeout(15000)
          for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
            try {
              const response = await fetch(url, { redirect: 'error', signal })
              if (!response.ok || response.headers.get('content-type') !== type) {
                await response.body?.cancel()
                return path
              }
              return source.equals(Buffer.from(await response.arrayBuffer())) ? url : path
            } catch {
              // Retry a transient connection failure within the same time budget.
            }
          }
          return path
        }))
        return { src: hero.src, type, srcset: images.map((image, index) => urls[index] + ' ' + image.width + 'w').join(', '),
          fallback: urls.at(-1)! }
      }
      let mirror
      let desktopMirror
      let printPreviews: Record<string, string> = {}
      let homeFormats: Awaited<ReturnType<typeof homePrintPreviews>>["formats"] = {}
      try {
        const response = await fetch(queryUrl, { signal: AbortSignal.timeout(8000) })
        if (!response.ok) throw new Error('Could not read the published cover')
        const { result } = await response.json() as { result: import("./src/lib/cmsQueries.ts").HomeEntry & { printSections?: HomePrintSection[], homePage?: import("./src/lib/cmsQueries.ts").CmsPageContent } }
        const printSections = result?.printSections ?? []
        if (result?.homePage) {
          const sections = adaptPageContent(result.homePage, []).sections ?? []
          const banners = sections.flatMap(section => section.kind === "banner" && section.slotKey === "harbor" ? [section.photo.src] : [])
          if (banners.length) printSections.push({ square: false, assets: banners, banner: true })
          printSections.push({ square: false, assets: homeSectionFrames(sections), previewOnly: true })
        }
        const home = await homePrintPreviews(printSections, assetBase,
          (fileName, source) => { this.emitFile({ type: 'asset', fileName, source }) })
        printPreviews = home.previews
        homeFormats = home.formats
        mirror = await mirrorCover(result?.hero, homeHeroImage)
        desktopMirror = await mirrorCover(result?.hero, { widths: homeHeroImage.widths.filter(w => w >= 960), quality: 79 }, 'pjpg')
      } catch (error) {
        this.warn('Using the responsive Sanity CDN cover directly for this build: ' + String(error))
      }
      let balconyImages: import("./src/lib/imageUrl.ts").BalconyImages = { photos: [] }
      if (pageContentMode !== 'stable') {
        try {
          const url = sanityReadQueryUrl(projectId, dataset, cmsPublishedPagesQuery)
          const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
          if (!response.ok) throw new Error('Could not read the published Balcony page')
          const { result } = await response.json() as { result: { pages: import("./src/lib/cmsQueries.ts").CmsPageContent[] } }
          const page = result.pages.find(p => p.pageKey === 'photobalcony')
          if (page) balconyImages = await buildBalconyImages(page, assetBase, useImageCdn,
            (fileName, source) => { this.emitFile({ type: 'asset', fileName, source }) },
            message => this.warn(message))
        } catch (error) {
          this.warn('Using the responsive Sanity CDN for the Balcony cover: ' + String(error))
        }
      }
      mkdirSync("node_modules/.tmp", { recursive: true })
      writeFileSync("node_modules/.tmp/balcony-images.json", JSON.stringify(balconyImages))
      const fontFace = (name: string, style: string) => {
        const bytes = readFileSync(new URL('./src/assets/photography-fonts/' + name + '.woff2', import.meta.url))
        return "@font-face{font-family:" + name + ";font-style:" + style + ";font-weight:600;font-display:block;src:url(data:font/woff2;base64," + bytes.toString('base64') + ") format('woff2')}"
      }
      const fonts = fontFace('PhotographyTitle', 'italic') + fontFace('GalleryWordmark', 'normal') + fontFace('GallerySuffix', 'normal')
        + 'main:has(>.hero) .page-title-band h1{font-family:PhotographyTitle,"Playfair Display",Georgia,serif}'
        + 'body:has(main>.hero) .brand-word{font-family:GalleryWordmark,"Playfair Display",Georgia,serif}'
        + 'body:has(main>.hero) .brand-word em{font-family:GallerySuffix,Poppins,Arial,sans-serif}'
      const suffix = (width: number) => new URL(sanityRenditionUrl('https://cdn.sanity.io/', width, homeHeroImage.quality)).search
      this.emitFile({ type: 'asset', fileName: 'photography-entry.json', source: JSON.stringify({
        queryUrl, homePublication: pageContentMode !== 'stable' ? { query: cmsHomePublicationQuery, url: sanityReadQueryUrl(projectId, dataset, '') } : undefined, assetBase, mediaBase: assetBase === galleryAssetBase ? publicMediaBase : assetBase, mirror, desktopMirror, desktopOptimized, coverFrame, printPreviews, homeFormats,
        fallback: suffix(homeHeroImage.fallbackWidth),
        candidates: homeHeroImage.widths.map(width => suffix(width) + ' ' + width + 'w'),
        fonts, imageOrigin: useImageCdn ? photoCdnBase : undefined,
      }) })
    },
    apply: 'build',
    transformIndexHtml(_html, context) {
      if (!projectId || context.path !== '/index.html') return
      const aboutUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsAboutQuery))
      const photoCatalogUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsPhotosQuery))
      const settingsUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsSiteSettingsQuery))
      const pageContentUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsPublishedPagesQuery))
      const usePageContent = pageContentMode !== 'stable'
      const homeUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsHomeEntryQuery(usePageContent)))
      // The CMS supplies a canonical asset URL. Generate its rendition suffixes
      // with the same encoder used by the React image.
      const renditions = (spec: typeof homeHeroImage) => {
        const suffix = (width: number) => new URL(sanityRenditionUrl('https://cdn.sanity.io/', width, spec.quality)).search
        return JSON.stringify({ sizes: spec.sizes, fallback: suffix(spec.fallbackWidth),
          candidates: spec.widths.map(width => suffix(width) + ' ' + width + 'w') })
      }
      const mapUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsCatalogQuery("map", usePageContent)))
      const archiveUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsCatalogQuery("archive", usePageContent)))
      const journalUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, cmsJournalQuery(usePageContent)))
      return [
        {
          tag: 'script',
          attrs: { id: 'gallery-cms-preload' },
          injectTo: 'head-prepend',
          children: `
    {
      const preload = (url, priority = 'auto') => {
        const request = document.createElement('link');
        request.rel = 'preload';
        request.as = 'fetch';
        request.fetchPriority = priority;
        request.crossOrigin = 'anonymous';
        request.href = url;
        document.head.append(request);
      };
      const params = new URLSearchParams(location.search);
      const preview = params.get('page-content-preview');
      const readPages = ${usePageContent} || preview === '1' || preview === 'true';
      const path = location.pathname.replace(/\\/$/, '') || '/';
      if (window.top === window.self && !window.opener && !params.has('studio-preview')) {
        if (path === '/about') {
          preload(readPages ? ${aboutUrl} : ${settingsUrl});
          try {
            if (!(${JSON.stringify(aboutContentCacheKey)} in localStorage)) {
              const photo = document.createElement('link');
              photo.rel = 'preload';
              photo.as = 'image';
              photo.fetchPriority = 'high';
              photo.imageSizes = ${JSON.stringify(aboutPortrait.sizes)};
              photo.imageSrcset = ${JSON.stringify(aboutPortrait.srcSet)};
              photo.href = ${JSON.stringify(aboutPortrait.src)};
              document.head.append(photo);
            }
          } catch { /* Private browsing can disable storage. */ }
        } else if (path === '/map' || path === '/map/route') {
          if (path === '/map') {
            const tiles = document.createElement('link');
            tiles.rel = 'preconnect';
            tiles.href = 'https://tile.openstreetmap.de';
            document.head.append(tiles);
          }
          if (readPages === ${usePageContent}) preload(${mapUrl});
        } else if (path === '/archive') {
          if (readPages === ${usePageContent}) preload(${archiveUrl}, 'high');
        } else if (path === '/journal' || path === '/photostory' || path.startsWith('/photos/') || path.startsWith('/stories/')) {
          if (readPages === ${usePageContent}) preload(${journalUrl});
        } else {
          const isHome = path === '/' || path === '/photography';
          const isBalcony = path === '/photobalcony';
          if (isHome || isBalcony) document.documentElement.dataset.entryRoute = isHome ? 'home' : 'balcony';
          const showCover = (hero, images) => {
            if (!hero?.src?.startsWith('https://cdn.sanity.io/images/')) return;
            const src = hero.src.replace(${JSON.stringify(galleryAssetBase)}, ${JSON.stringify(publicMediaBase)});
            const link = document.createElement('link');
            link.rel = 'preload';
            link.as = 'image';
            link.fetchPriority = 'high';
            link.imageSizes = images.sizes;
            link.imageSrcset = images.candidates.map(candidate => src + candidate).join(', ');
            link.href = src + images.fallback;
            document.head.append(link);
          };
          if (isHome && readPages === ${usePageContent}) {
            const request = window.__photographyEntry ? Promise.resolve(window.__photographyEntry) : fetch(${homeUrl}, { priority: 'high' }).then(async response => {
              if (!response.ok) return;
              const { result } = await response.json();
              showCover(result?.hero, ${renditions(homeHeroImage)});
              return result;
            }).catch(() => undefined);
            window.__galleryHomeEntry = { readPages, request };
          }
          if (readPages) {
            const pagesUrl = ${pageContentUrl};
            if (isBalcony) {
              window.__galleryBalconyPages = fetch(pagesUrl, { priority: 'high' }).then(async response => {
                if (!response.ok) return;
                const { result } = await response.json();
                const page = result?.pages?.find(p => p.pageKey === 'photobalcony');
                const hero = [page?.heroPhoto, ...(page?.sections ?? [])
                  .filter(slot => slot.type === 'heroSlot' && slot.isVisible !== false).map(slot => slot.photo)]
                  .find(photo => photo?.id && photo.title && photo.src && !photo.isHidden && photo.categoryIsVisible !== false);
                showCover(hero, ${renditions(balconyHeroImage)});
                return result;
              }).catch(() => undefined);
            } else preload(pagesUrl);
          }
          preload(${photoCatalogUrl});
        }
      }
    }
  `,
        },
      ]
    },
  }
}

// Let Photography paint its server-rendered cover without a stylesheet request.
function styledEntryShell() {
  return readFileSync('dist/index.html', 'utf8').replace(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+)"[^>]*>/g,
    (_tag, href: string) => '<style>' + readFileSync('dist' + href, 'utf8') + '</style>')
}

function archiveShell() {
  const early: string[] = []
  const shell = readFileSync('dist/index.html', 'utf8')
    .replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, '')
    .replace(/<meta (?:charset=|name="viewport")[^>]*>/gi, tag => { early.push(tag); return '' })
    .replace(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+)"[^>]*>/g, (_tag, href: string) => {
      early.push('<style>' + readFileSync('dist' + href, 'utf8') + '</style>')
      return ''
    })
  return shell.replace('<head>', () => '<head>' + early.join(''))
}

// https://vite.dev/config/
export default defineConfig(async ({ mode, command, isSsrBuild }): Promise<UserConfig> => {
  const env = loadEnv(mode, process.cwd(), '')
  const isPublishedGalleryBuild = command === 'build' && env.VITE_SANITY_PROJECT_ID === 'zj2ik922' &&
    (env.VITE_SANITY_DATASET ?? 'production') === 'production'
  const useImageCdn = isPublishedGalleryBuild && env.VITE_BUNNY_GALLERY_CDN !== '0'
  const useDesktopCoverCdn = useImageCdn && env.VITE_GALLERY_COVER_CDN === '1'
  const sanityProjectId = env.VITE_SANITY_PROJECT_ID || 'zj2ik922'
  const cmsProxy = env.SANITY_DEV_HTTPS_PROXY
  const prints = isPublishedGalleryBuild
    ? await preparePrints(env.VITE_SANITY_PROJECT_ID, 'production', Boolean(isSsrBuild)) : {}

  return {
    define: {
      __PUBLISHED_PRINTS__: JSON.stringify(prints),
      __GALLERY_IMAGE_CDN__: JSON.stringify(useImageCdn),
      __ARCHIVE_CAPTURE_DATES__: JSON.stringify(Object.fromEntries(archiveSnapshot
        .filter(photo => photo.capturedAt)
        .map(photo => [photo.hash, photo.capturedAt]))),
      __LAST_UPDATE__: JSON.stringify(new Date().toISOString()),
    },
    build: {
      ...(isSsrBuild ? { outDir: 'dist-ssr', copyPublicDir: false } : {}),
      rolldownOptions: isSsrBuild ? { output: { entryFileNames: 'archive.mjs', codeSplitting: false } }
        : { input: { gallery: 'index.html', privacy: 'privacy/index.html' } },
    },
    ssr: { noExternal: true },
    plugins: isSsrBuild ? [react(), {
      name: "archive-document-assets",
      async generateBundle() {
        const photoShell = styledEntryShell().replace(/(<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>)([\s\S]*?)(<\/body>)/,
          (_match, preload: string, rest: string, end: string) => rest + preload + end)
        this.emitFile({ type: 'asset', fileName: 'photography.html', source: photoShell })
        this.emitFile({ type: 'asset', fileName: 'entry.html', source: archiveShell() });
        const images = "node_modules/.tmp/balcony-images.json";
        if (env.VITE_SANITY_PROJECT_ID && existsSync(images)) {
          this.emitFile({ type: 'asset', fileName: 'balcony-images.json', source: readFileSync(images) });
        }
        const result = await bundleScript({ entryPoints: ["src/archiveFirstRows.ts"], bundle: true, minify: true, format: "iife", write: false });
        this.emitFile({ type: "asset", fileName: "rows.js", source: result.outputFiles[0].text });
        const homepage = await bundleScript({ entryPoints: ["src/homepageFirstPhotos.ts"], bundle: true, minify: true, format: "iife", write: false });
        this.emitFile({ type: "asset", fileName: "homepage-photos.js", source: homepage.outputFiles[0].text });
      },
    }] : [
      react(),
      {
        name: 'photo-cdn-fallback',
        transformIndexHtml(_html, context) {
          if (!(useImageCdn || useDesktopCoverCdn) || context.path !== '/index.html') return
          return [{ tag: 'script', injectTo: 'head-prepend', attrs: { id: 'photo-cdn-fallback' },
            children: `document.addEventListener('error', event => (${retryCdnPhoto.toString()})(event, ${JSON.stringify(deliveryPrefixes)}), true);` }]
        },
      },
      { name: 'published-photo-files', apply: 'build', async writeBundle(options) {
        const dist = options.dir ?? 'dist'
        await copyPrints(prints, dist)
        if (useImageCdn) await writeGalleryImageManifest(dist, prints)
      } },
      {
        name: 'privacy-entry',
        configureServer(server) { server.middlewares.use(privacyEntry) },
        configurePreviewServer(server) { server.middlewares.use(privacyEntry) },
      },
      dropWoffFallback(),
      fontPreloadPlugin(),
      routeAssetPreloadPlugin(env.VITE_SANITY_PROJECT_ID && galleryReadQueryUrl(env.VITE_SANITY_PROJECT_ID,
        env.VITE_SANITY_DATASET ?? 'production', cmsCatalogQuery('map', env.VITE_PAGE_CONTENT_MODE !== 'stable'))),
      cmsPreloadPlugin(env.VITE_SANITY_PROJECT_ID, env.VITE_SANITY_DATASET ?? 'production', env.VITE_PAGE_CONTENT_MODE, useImageCdn, useDesktopCoverCdn),
    ],
    server: {
      proxy: {
        "^/gallery-media/[a-fA-F0-9]+-[0-9]+x[0-9]+\\.[a-zA-Z0-9]+(?:\\?|$)": {
          target: "https://cdn.sanity.io", changeOrigin: true,
          configure: proxy => proxy.on("proxyReq", req => {
            for (const key of ["authorization", "cookie", "origin"]) req.removeHeader(key)
          }),
          rewrite: path => path.replace("/gallery-media/", "/images/zj2ik922/production/"),
        },
        "^/gallery-data/v2025-02-19/data/query/production(?:\\?|$)": {
          target: "https://zj2ik922.apicdn.sanity.io", changeOrigin: true,
          configure: proxy => proxy.on("proxyReq", req => {
            for (const key of ["authorization", "cookie", "origin"]) req.removeHeader(key)
          }),
          rewrite: path => path.replace("/gallery-data", ""),
        },
        "/sanity": {
          target: `https://${sanityProjectId}.api.sanity.io`,
          agent: cmsProxy ? new Agent({ proxyEnv: { HTTPS_PROXY: cmsProxy }, keepAlive: true }) : undefined,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/sanity/, ""),
          configure: (proxy) => {
            proxy.on("start", (incoming) => {
              // Long GROQ reads use a same-origin POST. Forward it as an anonymous API read.
              if (incoming.method === "POST" && /^\/v\d{4}-\d{2}-\d{2}\/data\/query\/[^/?]+(?:\?|$)/.test(incoming.url ?? "")) {
                delete incoming.headers.origin;
                delete incoming.headers.authorization;
                delete incoming.headers.cookie;
              }
            });
          },
        },
      },
    },
  }
})
