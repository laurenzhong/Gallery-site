function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

export function renderPhotographyEntry(shell, config, entry, renderer, photoScript, publicationPath, { deferApplication = false } = {}) {
  // Allow the first carousel slide to paint progressive scans as they arrive.
  const firstSlide = '#photography .landscape-main:not(:has(.landscape-image-unavailable,.landscape-image--previous)) .landscape-image--active[data-ready="false"]{opacity:1;background:transparent;color:transparent}';
  let html = shell.replace("</head>", () => `<style>${config.fonts}${firstSlide}</style></head>`);
  const { printSections, homePage, ...publicEntry } = entry;
  const sections = homePage && renderer.photographySections(homePage);
  const { hero } = publicEntry;
  const hasCover = hero?.src?.startsWith(config.assetBase) && hero.width > 0 && hero.height > 0;
  const mirror = config.mirror?.src === hero?.src ? config.mirror : undefined;
  const desktopMirror = mirror && config.desktopMirror?.src === hero.src ? config.desktopMirror : undefined;
  const formats = {};
  const frames = [];
  const visible = new Set(printSections?.flatMap(section => section.assets));
  const mainFrames = new Set(sections && renderer.homeSectionFrames(sections));
  for (const [asset, bytes] of Object.entries(config.printPreviews ?? {})) {
    if (visible.has(config.assetBase + asset)) {
      if (config.homeFormats?.[asset]?.length) formats[asset] = config.homeFormats[asset];
      // Reuse the embedded preview while the card waits for its download slot.
      frames.push(`:is(.plants-reference-photo,.feature-card)[data-print="${asset}"]{background:center/cover no-repeat url(data:image/avif;base64,${bytes})}`);
    }
    if (mainFrames.has(config.assetBase + asset)) {
      frames.push(`#photography [data-home-frame="${asset}"]{background-image:url(data:image/avif;base64,${bytes});background-position:center;background-repeat:no-repeat;background-size:cover}#photography .landscape-main[data-home-frame="${asset}"]{background-size:contain}`);
    }
  }
  if (frames.length) html = html.replace("</body>", () => "<style>" + frames.join("") + "</style></body>");
  const initial = JSON.stringify({ ...publicEntry, mirror, desktopMirror, formats }).replace(/</g, "\\u003c");
  let head = `<script>window.__photographyEntry=${initial}</script>`;
  if (sections) head += '<noscript><style>#photography img[data-home-src]{display:none}</style></noscript>';
  if (config.imageOrigin) head = `<link rel="preconnect" href="${config.imageOrigin}">` + head;
  if (publicationPath) {
    // The versioned catalogue and this document are built and deployed together.
    html = html.replace(/<script id="gallery-cms-preload"[^>]*>[\s\S]*?<\/script>/, "");
    const application = deferApplication && hasCover && sections &&
      /<script\b(?=[^>]*\btype="module")(?=[^>]*\bsrc="([^"]+)")[^>]*><\/script>/.exec(html);
    const modulePreload = /<link\b(?=[^>]*\brel="modulepreload")(?=[^>]*\bhref="([^"]+)")[^>]*>/g;
    const preloads = application && [...html.matchAll(modulePreload)].map(([, href]) => href);
    if (application) html = html.replace(application[0], "").replace(modulePreload, "");
    head += `<script>
      {
        const isPublicHome = window.top === window.self && !window.opener && !new URLSearchParams(location.search).has('studio-preview');
        if (isPublicHome) {
          document.documentElement.dataset.entryRoute = 'home';
          window.__galleryHomeEntry = {readPages:true, request:Promise.resolve(window.__photographyEntry)};
        }
        const loadPublication = () => {
          if (!isPublicHome) return;
          window.__galleryHomePublication = fetch(${JSON.stringify(publicationPath)}, {priority:'low'})
            .then(r => r.ok ? r.json() : undefined).then(body => body?.result).catch(() => undefined);
          window.__galleryBalconyPages = window.__galleryHomePublication.then(data => data?.publication);
        };
        ${application ? `
        const gate = new AbortController();
        const boot = () => {
          if (gate.signal.aborted) return;
          gate.abort();
          clearTimeout(deadline);
          loadPublication();
          for (const href of ${JSON.stringify(preloads)}) {
            const link = document.createElement('link');
            link.rel = 'modulepreload';
            link.crossOrigin = 'anonymous';
            link.href = href;
            document.head.append(link);
          }
          const mount = () => {
            const script = document.createElement('script');
            script.type = 'module';
            script.src = ${JSON.stringify(application[1])};
            script.crossOrigin = 'anonymous';
            document.head.append(script);
          };
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once:true});
          else mount();
        };
        const deadline = setTimeout(boot, Math.max(0, 3200 - performance.now()));
        const options = {capture:true, passive:true, signal:gate.signal};
        const coverSettled = event => {
          const image = event.target;
          if (!(image instanceof HTMLImageElement) || !image.hasAttribute('data-entry-cover')) return;
          if (event.type === 'error') {
            // The document has already switched to the origin. Do not start
            // the broken mirror again when React takes over.
            window.__photographyEntry.mirror = undefined;
            boot();
            return;
          }
          const afterPaint = () => requestAnimationFrame(() => requestAnimationFrame(boot));
          if (typeof image.decode === 'function') image.decode().then(afterPaint, boot);
          else afterPaint();
        };
        document.addEventListener('load', coverSettled, options);
        document.addEventListener('error', coverSettled, options);
        for (const event of ['pointerdown', 'click', 'keydown', 'wheel', 'touchstart', 'scroll']) {
          window.addEventListener(event, boot, options);
        }
        if (!isPublicHome || location.hash || window.scrollY > 0) boot();
        ` : 'loadPublication();'}
      }
    </script>`;
  }
  if (hasCover) {
    const photoUrl = (config.mediaBase ?? config.assetBase) + hero.src.slice(config.assetBase.length);
    const src = escapeHtml(photoUrl + config.fallback);
    const srcset = escapeHtml(config.candidates.map(candidate => photoUrl + candidate).join(", "));
    const responsive = `srcset="${srcset}" sizes="100vw"`;
    const preload = mirror ? `type="image/webp" href="${mirror.fallback}" imagesrcset="${mirror.srcset}"` : `href="${src}" imagesrcset="${srcset}"`;
    const narrow = desktopMirror ? 'media="(width < 960px)"' : '';
    head = `<link rel="preload" as="image" fetchpriority="high" ${narrow} ${preload} imagesizes="100vw">` + head;
    if (desktopMirror) head = `<link rel="preload" as="image" fetchpriority="high" media="(min-width: 960px)" type="image/jpeg" href="${desktopMirror.fallback}" imagesrcset="${desktopMirror.srcset}" imagesizes="100vw">` + head;
    const title = escapeHtml(entry.pageTitle?.trim() || "Photography");
    const photo = `<img class="hero-image" data-entry-cover ${responsive} src="${src}" width="${Number(hero.width)}" height="${Number(hero.height)}" alt="" fetchpriority="high">`;
    const desktop = desktopMirror ? `<source media="(min-width: 960px)" type="image/jpeg" srcset="${desktopMirror.srcset}" sizes="100vw">` : '';
    const picture = mirror ? `<picture>${desktop}<source type="image/webp" srcset="${mirror.srcset}" sizes="100vw">${photo}</picture>` : photo;
    const firstScreen = `<main><section class="page-title-band"><h1>${title}</h1></section><section class="hero">${picture}</section><!--entry-gallery--></main>`;
    const coverStyle = config.coverFrame?.src === hero.src
      ? '<style>.hero-image[data-entry-cover]{background-image:url(data:image/webp;base64,' + config.coverFrame.image + ')}</style>' : '';
    html = html.replace('<!--photography-cover--></div>', () => `${firstScreen}</div>${coverStyle}`);
  }
  if (sections) {
    const state = JSON.stringify(sections).replace(/</g, "\\u003c");
    const markup = renderer.photographyGallery(sections, formats).replace(/<img\b[^>]*\bdata-home-src="[^"]+"[^>]*>/g, image => {
      // The no-script copy keeps one JPEG source; its responsive AVIF srcset would
      // otherwise duplicate every candidate URL in the document.
      const native = image
        .replace(/\sdata-home-(?:srcset|slot|frame|rail)="[^"]*"/g, "")
        .replace(/\bdata-home-src=/g, "src=")
        .replace(/\ssizes="[^"]*"/g, "");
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
