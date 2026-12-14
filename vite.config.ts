import { galleryFeatureQuery } from "./src/lib/galleryFeatureQuery.ts"
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { latestPublication, readPublication } from "./src/lib/publicationActivity.ts"
import { storyPublicationRows } from "./src/lib/storyPublication.ts"
import { defineConfig, loadEnv, type Connect, type Plugin, type Rollup, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { build as bundleScript } from 'esbuild'
import type { GalleryImageRelease } from './scripts/gallery-image-release.ts'
import { exhibitionPreviewStyle } from './scripts/exhibition-preview.ts'
import { galleryImageBase, galleryImageReleaseFile } from './src/lib/galleryImagePaths.ts'
import { sharedHomeFormats } from './src/lib/publishedPrints.ts'
import { cmsHomePublicationQuery, cmsHomePrintSections, cmsHomeEntryModules } from './src/lib/cmsQueries.ts'
import archiveSnapshot from "./src/data/yearArchive.json" with { type: "json" }
import frameMetadata from "./src/components/explore/frames.json" with { type: "json" }
import { Agent } from 'node:https'
import { balconyHeroImage, homeHeroImage, galleryAssetBase, galleryMediaBase, sanityRenditionUrl } from './src/lib/imageUrl.ts'
import { bundledAboutPortrait } from './src/lib/aboutPortrait.ts'
import { deliveryPrefixes, photoCdnBase, photoDeliveryUrl, retryCdnPhoto } from './src/lib/photoDelivery.ts'
import { retryPublishedPrint } from './src/lib/printFallback.ts'
import { aboutContentCacheKey, cmsAboutQuery, cmsHomeEntryQuery, cmsJournalQuery, cmsCatalogQuery, cmsPublishedPagesQuery, cmsPhotosQuery, cmsSiteSettingsQuery, galleryReadQueryUrl, sanityReadQueryUrl } from './src/lib/cmsQueries.ts'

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
function routeAssetPreloadPlugin(): Plugin {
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
      const routes = Object.fromEntries([['/journal', 'Journal'], ['/map', 'MapHubDemo'], ['/field-notes', 'FieldReader'], ['/map/route', 'TrailRouteExperiment'], ['/archive', 'YearArchiveExperiment'], ['/yearbook', 'Explore'], ['/light-clock', 'ClockReader'], ['/exhibitions', 'Exhibition'], ['/exhibition', 'Exhibition'], ['/photobalcony', 'BalconyView']].map(([path, name]) => {
        const assets = assetsFor(chunks.find(chunk => chunk.facadeModuleId?.endsWith(`/${name}.tsx`)), path === '/map')
        return [path, [...assets].filter(file => !shell.has(file))]
      }))
      const printAssets = assetsFor(chunks.find(chunk => chunk.facadeModuleId?.endsWith('/archivePrintView.ts')))
      const prints = [...printAssets].filter(file => !shell.has(file) && !routes['/archive'].includes(file))
      // Keep the budget check independent of content hashes and chunk names.
      // Only public asset names leave the build, never local source paths.
      const printModules = /\/components\/explore\/(?:frames\.json|archiveFrames\.ts|archivePrintView\.ts|Prints\.tsx|PrintGrid\.tsx|printColours\.ts|prints\.css)(?:\?|$)/
      const printChunks = chunks.filter(chunk => chunk.moduleIds.some(id => printModules.test(id.replaceAll('\\', '/'))))
        .map(chunk => chunk.fileName)
      this.emitFile({
        type: 'asset', fileName: '.vite/route-preloads.json',
        source: JSON.stringify({ shell: [...shell], routes, prints, printChunks }),
      })
      // The public atlas has a static document. Let the HTML preload scanner
      // discover its files without running the bootstrap for every gallery page.
      const atlasLinks = routes['/map'].map(file => file.endsWith('.css')
        ? '<link rel="stylesheet" crossorigin href="/' + file + '">'
        : '<link rel="modulepreload" crossorigin href="/' + file + '">')
      const geography = Object.values(bundle).find(file => file.type === 'asset' && file.names.includes('east-asia.svg'))
      if (geography) atlasLinks.push('<link id="atlas-geography-preload" rel="preload" as="image" fetchpriority="high" href="/' + geography.fileName + '">')
      const atlasHtml = String(html.source)
        .replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, '')
        .replace('</head>', () => atlasLinks.join('') + '</head>')
        .replace(/<title>[^<]*<\/title>/, '<title>Map | Queenstown.top</title><link rel="canonical" href="/map">')
        .replace('<meta property="og:title" content="Queenstown.top | Photography"', '<meta property="og:title" content="Map | Queenstown.top"')
        .replace('<div id="root"', '<div data-atlas-entry id="root"')
      this.emitFile({ type: 'asset', fileName: 'atlas-entry.html', source: atlasHtml })
      html.source = html.source.replace('<head>', `<head><script>{
        const path = location.pathname.replace(/\\/$/, '');
        const archive = path === '/colors' || path === '/contact-sheet' || path === '/archive';
        const assets = ${JSON.stringify(routes)}[archive ? '/archive' : path] || [];
        if (archive) {
          const params = new URLSearchParams(location.search);
          if (path !== '/archive' || params.get('view') === 'colour' || params.get('layout') === 'sheet')
            assets.push(...${JSON.stringify(prints)});
        }
        for (const asset of assets) {
          const link = document.createElement('link');
          if (asset.endsWith('.css')) { link.rel = 'preload'; link.as = 'style'; }
          else { link.rel = 'modulepreload'; }
          link.crossOrigin = 'anonymous';
          link.href = '/' + asset;
          document.head.append(link);
        }
      }</script>`)
    },
  }
}

function cmsPreloadPlugin(projectId: string | undefined, dataset: string, pageContentMode: string | undefined, useImageCdn: boolean, images?: GalleryImageRelease): Plugin {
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
      const { mirror, desktopMirror, coverFrame, printPreviews } = images?.entry ?? {}
      const homeFormats = images && sharedHomeFormats(images.entry.homeFormats, images.files, images.archiveAvifs)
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
        queryUrl, homePublication: pageContentMode !== 'stable' ? { query: cmsHomePublicationQuery, url: sanityReadQueryUrl(projectId, dataset, '') } : undefined, assetBase, mediaBase: assetBase === galleryAssetBase ? publicMediaBase : assetBase, mirror, desktopMirror, coverFrame, printPreviews, homeFormats,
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
      const atlasUrl = JSON.stringify(galleryReadQueryUrl(projectId, dataset, galleryFeatureQuery(["atlasSettings"])))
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
        } else if (path === '/map' || path === '/map/route' || path === '/field-notes') {
          if (path !== '/map/route' || params.get('route') === 'maclehose-section-2') {
            preload(${atlasUrl});
            const tiles = document.createElement('link');
            tiles.rel = 'preconnect';
            tiles.href = 'https://tile.openstreetmap.de';
            document.head.append(tiles);
          }
          if (readPages === ${usePageContent}) preload(${mapUrl});
        } else if (['/archive', '/colors', '/contact-sheet', '/yearbook', '/light-clock', '/exhibition', '/exhibitions'].includes(path)) {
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
                showCover(hero, ${renditions({ ...balconyHeroImage, sizes: '100vw' })});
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

// Use the same published selection in the static homepage and React.
async function publishedFeatures(project: string, dataset: string, ssr: boolean) {
  const file = 'node_modules/.tmp/gallery-features.json'
  if (ssr && existsSync(file)) {
    const snapshot = JSON.parse(readFileSync(file, 'utf8'))
    if (snapshot.project === project && snapshot.dataset === dataset) return snapshot.documents
  }
  let documents = {}
  try {
    const url = sanityReadQueryUrl(project, dataset, galleryFeatureQuery())
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    documents = (await response.json()).result ?? {}
  } catch {
    console.warn('Gallery settings unavailable. Using built-in curations until the first successful read.')
  }
  mkdirSync('node_modules/.tmp', { recursive: true })
  writeFileSync(file, JSON.stringify({ project, dataset, documents }))
  return documents
}

// https://vite.dev/config/
export default defineConfig(async ({ mode, command, isSsrBuild }): Promise<UserConfig> => {
  const env = loadEnv(mode, process.cwd(), '')
  const isPublishedGalleryBuild = command === 'build' && env.VITE_SANITY_PROJECT_ID === 'zj2ik922' &&
    (env.VITE_SANITY_DATASET ?? 'production') === 'production'
  const useImageCdn = isPublishedGalleryBuild && env.VITE_BUNNY_GALLERY_CDN !== '0'
  const sanityProjectId = env.VITE_SANITY_PROJECT_ID || 'zj2ik922'
  const cmsProxy = env.SANITY_DEV_HTTPS_PROXY
  const images: GalleryImageRelease | null = useImageCdn && existsSync(galleryImageReleaseFile)
    ? JSON.parse(readFileSync(galleryImageReleaseFile, 'utf8'))
    : null
  if (images && (images.project !== env.VITE_SANITY_PROJECT_ID || images.dataset !== (env.VITE_SANITY_DATASET ?? 'production') ||
      images.pageContentMode !== (env.VITE_PAGE_CONTENT_MODE === 'stable' ? 'stable' : 'published'))) {
    throw new Error('Gallery image release does not match the Sanity project, dataset, or page content mode')
  }

  const captureDates = {
    ...Object.fromEntries(archiveSnapshot.filter(photo => photo.capturedAt).map(photo => [photo.hash, photo.capturedAt])),
    ...images?.archiveCaptureDates,
  }
  const features = command === 'build' && env.VITE_SANITY_PROJECT_ID
    ? await publishedFeatures(env.VITE_SANITY_PROJECT_ID, env.VITE_SANITY_DATASET ?? 'production', !!isSsrBuild)
    : {}
  return {
    define: {
      __GALLERY_FEATURES__: JSON.stringify(features),
      __PUBLISHED_PRINTS__: JSON.stringify(images?.prints ?? {}),
      __HOME_GALLERY_JPEGS__: JSON.stringify(images?.homeGalleryJpegs ?? {}),
      __ARCHIVE_GRID_WEBPS__: JSON.stringify(images?.archiveGridWebps ?? {}),
      __ARCHIVE_AVIFS__: JSON.stringify(images?.archiveAvifs ?? {}),
      __PRINT_AVIFS__: JSON.stringify(images?.printAvifs ?? {}),
      __GALLERY_IMAGE_RELEASE__: JSON.stringify(Boolean(images)),
      __GALLERY_IMAGE_CDN__: JSON.stringify(useImageCdn),
      __ARCHIVE_CAPTURE_DATES__: JSON.stringify(captureDates),
      // Map routes only need missing times, never the print palette and camera metadata.
      __ATLAS_FALLBACK_DATES__: JSON.stringify(Object.fromEntries(frameMetadata
        .filter(frame => frame.at && !captureDates[frame.hash]).map(frame => [frame.hash, frame.at]))),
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
        const preview = images ? await exhibitionPreviewStyle(features, images.files, asset => {
          // Distinguish a failed CDN read from a template dropping a verified preview.
          this.emitFile({ type: 'asset', fileName: 'unavailable-preview.json', source: JSON.stringify(asset) })
        }) : ''
        this.emitFile({ type: 'asset', fileName: 'photography.html', source: photoShell.replace('</head>', () => preview + '</head>') })
        this.emitFile({ type: 'asset', fileName: 'entry.html', source: archiveShell() });
        if (images) {
          this.emitFile({ type: 'asset', fileName: 'balcony-images.json', source: JSON.stringify(images.entry.balconyImages) });
        }
        const result = await bundleScript({ entryPoints: ["src/archiveFirstRows.ts"], bundle: true, minify: true, format: "iife", write: false });
        this.emitFile({ type: "asset", fileName: "rows.js", source: result.outputFiles[0].text });
        const homepage = await bundleScript({ entryPoints: ["src/homepageFirstPhotos.ts"], bundle: true, minify: true, format: "iife", write: false });
        this.emitFile({ type: "asset", fileName: "homepage-photos.js", source: homepage.outputFiles[0].text });
      },
    }] : [
      react(),
      {
        name: 'gallery-entry-motion',
        transformIndexHtml() {
          // Classify the visit before the static title or cover can paint.
          return [
            { tag: 'style', injectTo: 'head',
              children: readFileSync(new URL('./src/styles/entryMotion.css', import.meta.url), 'utf8') },
            { tag: 'script', injectTo: 'head',
              children: readFileSync(new URL('./src/entryMotion.js', import.meta.url), 'utf8') },
          ]
        },
      },
      {
        name: 'photo-cdn-fallback',
        transformIndexHtml(_html, context) {
          if (!useImageCdn || context.path !== '/index.html') return
          return [{ tag: 'script', injectTo: 'head-prepend', attrs: { id: 'photo-cdn-fallback' },
            children: `document.addEventListener('error', event => {
              (${retryPublishedPrint.toString()})(event, ${JSON.stringify(galleryImageBase)});
              if (!event.cancelBubble) (${retryCdnPhoto.toString()})(event, ${JSON.stringify(deliveryPrefixes)}, ${JSON.stringify(galleryImageBase)});
            }, true);` }]
        },
      },
      { name: 'published-photo-metadata', apply: 'build', generateBundle() {
        if (images) this.emitFile({ type: 'asset', fileName: 'assets/gallery-image-manifest.json', source: JSON.stringify({ files: images.files }) })
      } },
      {
        name: 'public-work-date',
        configureServer(server) {
          server.middlewares.use('/gallery-update.json', async (_req, res) => {
            res.setHeader('Content-Type', 'application/json')
            res.setHeader('Cache-Control', 'no-store')
            try {
              let latest = 0
              if (env.VITE_SANITY_PROJECT_ID) {
                const snapshot = await readPublication(sanityProjectId, env.VITE_SANITY_DATASET ?? 'production')
                const now = Date.now()
                const stories = storyPublicationRows(snapshot, env.VITE_PAGE_CONTENT_MODE !== 'stable', now)
                latest = latestPublication(snapshot.photos, stories.filter(row => row.visible), now)
              }
              res.end(JSON.stringify({ updatedAt: latest ? new Date(latest).toISOString() : null }))
            } catch {
              res.statusCode = 503
              res.end(JSON.stringify({ updatedAt: null }))
            }
          })
        },
      },
      {
        name: 'privacy-entry',
        configureServer(server) { server.middlewares.use(privacyEntry) },
        configurePreviewServer(server) { server.middlewares.use(privacyEntry) },
      },
      dropWoffFallback(),
      fontPreloadPlugin(),
      routeAssetPreloadPlugin(),
      cmsPreloadPlugin(env.VITE_SANITY_PROJECT_ID, env.VITE_SANITY_DATASET ?? 'production', env.VITE_PAGE_CONTENT_MODE, useImageCdn, images ?? undefined),
    ],
    server: {
      fs: {
        // Retain Vite's built-in protections and keep private print assets off the dev server.
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
          '**/server/assets/ethan/**', '**/dist-ssr/photo-gifts/**', '**/.qa/**'],
      },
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


