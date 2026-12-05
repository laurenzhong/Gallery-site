function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export function renderPhotographyEntry(shell, config, entry, renderer, photoScript, publicationPath) {
  // Allow the first carousel slide to paint progressive scans as they arrive.
  const firstSlide = '#photography .landscape-main:not(:has(.landscape-image-unavailable)) > .landscape-image--active[data-ready="false"]:first-child{opacity:1;background:transparent;color:transparent}';
  let html = shell.replace("</head>", () => `<style>${config.fonts}${firstSlide}</style></head>`);
  const { printSections, homePage, ...publicEntry } = entry;
  const sections = homePage && renderer.photographySections(homePage);
  const { hero } = publicEntry;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const desktopMirror = mirror && config.desktopMirror?.src === hero.src ? config.desktopMirror : undefined;
  const desktopOptimized = desktopMirror && config.desktopOptimized?.src === hero.src ? config.desktopOptimized : undefined;
  const formats = {};
  const frames = [];
  const visible = new Set(printSections?.flatMap(section => section.assets));
  const mainFrames = new Set(sections && renderer.homeSectionFrames(sections));
  for (const [asset, bytes] of Object.entries(config.printPreviews ?? {})) {
    if (visible.has(config.assetBase + asset)) {
      if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
      frames.push(`.plants-reference-photo[data-print="${asset}"]{background:center/cover no-repeat url(data:image/avif;base64,${bytes})}`);
    }
    if (mainFrames.has(config.assetBase + asset)) {
      if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
      frames.push(`#photography [data-home-frame="${asset}"]{background-image:url(data:image/avif;base64,${bytes});background-position:center;background-repeat:no-repeat;background-size:cover}#photography .landscape-main[data-home-frame="${asset}"]{background-size:contain}`);
    }
  }
  if (frames.length) html = html.replace("</body>", () => "<style>" + frames.join("") + "</style></body>");
  const initial = JSON.stringify({ ...publicEntry, mirror, desktopMirror, desktopOptimized, formats }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script>`;
  if (sections) head += '<noscript><style>#photography img[data-home-src]{display:none}</style></noscript>';
  if (config.imageOrigin) head = `<link rel="preconnect" href="${config.imageOrigin}">` + head;
  if (publicationPath) {
    // The versioned catalogue and this document are built and deployed together.
    html = html.replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, "");
    head += `<script>
      if (window.top === window.self && !window.opener && !new URLSearchParams(location.search).has('studio-preview')) {
        document.documentElement.dataset.entryRoute = 'home';
        window.__galleryHomeEntry = {readPages:true, request:Promise.resolve(window.__photographyEntry)};
        window.__galleryHomePublication = fetch(${JSON.stringify(publicationPath)}, {priority:'low'})
          .then(r => r.ok ? r.json() : undefined).then(body => body?.result).catch(() => undefined);
        window.__galleryBalconyPages = window.__galleryHomePublication.then(data => data?.publication);
      }
    </script>`;
  }
  if (hero?.src?.startsWith(config.assetBase) && hero.width > 0 && hero.height > 0) {
    const photoUrl = (config.mediaBase ?? config.assetBase) + hero.src.slice(config.assetBase.length);
    const src = escapeHtml(photoUrl + config.fallback);
    const srcset = escapeHtml(config.candidates.map(candidate => photoUrl + candidate).join(", "));
    const responsive = `srcset="${srcset}" sizes="100vw"`;
    const preload = mirror ? `type="image/webp" href="${mirror.fallback}" imagesrcset="${mirror.srcset}"` : `href="${src}" imagesrcset="${srcset}"`;
    const narrow = desktopMirror ? 'media="(width < 960px)"' : '';
    head = `<link rel="preload" as="image" fetchpriority="high" ${narrow} ${preload} imagesizes="100vw">` + head;
    const desktopPreload = desktopOptimized ?? desktopMirror;
    if (desktopPreload) head = `<link rel="preload" as="image" fetchpriority="high" media="(min-width: 960px)" type="${desktopOptimized ? 'image/avif' : 'image/jpeg'}" href="${desktopPreload.fallback}" imagesrcset="${desktopPreload.srcset}" imagesizes="100vw">` + head;
    const title = escapeHtml(entry.pageTitle?.trim() || "Photography");
    const photo = `<img class="hero-image" data-entry-cover ${responsive} src="${src}" width="${Number(hero.width)}" height="${Number(hero.height)}" alt="" fetchpriority="high">`;
    const desktop = desktopMirror ? `<source media="(min-width: 960px)" type="image/jpeg" srcset="${desktopMirror.srcset}" sizes="100vw">` : '';
    const avif = desktopOptimized ? `<source media="(min-width: 960px)" type="image/avif" srcset="${desktopOptimized.srcset}" sizes="100vw">` : '';
    const picture = mirror ? `<picture>${avif}${desktop}<source type="image/webp" srcset="${mirror.srcset}" sizes="100vw">${photo}</picture>` : photo;
    const firstScreen = `<main><section class="page-title-band"><h1>${title}</h1></section><section class="hero">${picture}</section><!--entry-gallery--></main>`;
    const coverStyle = config.coverFrame?.src === hero.src
      ? '<style>.hero-image[data-entry-cover]{background-image:url(data:image/webp;base64,' + config.coverFrame.image + ')}</style>' : '';
    html = html.replace('<!--photography-cover--></div>', () => `${firstScreen}</div>${coverStyle}`);
  }
  if (sections) {
    const state = JSON.stringify(sections).replace(/</g, "\\u003c");
    const markup = renderer.photographyGallery(sections, formats).replace(/<img\b[^>]*\bdata-home-src="[^"]+"[^>]*>/g, image => {
      const native = image.replace(/\bdata-home-(srcset|src)=/g, "$1=").replace(/\sdata-home-rail=""/g, "");
      return image + "<noscript>" + native + "</noscript>";
    });
    if (!html.includes("<!--entry-gallery-->")) {
      html = html.replace("<!--photography-cover-->", "<main><!--entry-gallery--></main>");
    }
    html = html.replace("<!--entry-gallery-->", () => markup)
      .replace("</body>", () => `<script>window.__photographyEntry.sections=${state};${photoScript}</script></body>`);
  }
  // The preload scanner needs the mobile viewport before choosing a cover.
  const metadata = [];
  html = html.replace(/<meta (?:charset=|name="viewport")[^>]*>/gi, tag => { metadata.push(tag); return ""; });
  return html.replace("<head>", () => "<head>" + metadata.join("") + head);
}
