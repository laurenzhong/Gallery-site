export function slugify(value) {
  return value.trim().toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}-]+/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function filenameSlug(filename) {
  const baseName = filename.replace(/\.[^.]+$/, "");
  return slugify(baseName) || encodeURIComponent(baseName.toLowerCase());
}

export function htmlEscape(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function photoPagePath(slug) {
  // The sitemap already encodes names composed entirely of symbols.
  return new URL("/photos/" + slug, "https://localhost").pathname;
}

export function addNativePhotoLink(html, slug) {
  const style = '<style>#native-photo-link{display:none}.photo-module-failed #native-photo-link{display:block}</style>' +
    '<noscript><style>#native-photo-link{display:block}</style></noscript>';
  const root = '<div id="root"><main id="native-photo-link" class="detail-page"><a href="'+
    htmlEscape(photoPagePath(slug))+'?view=photo">Open photograph</a></main></div>';
  const showLink = "let studio=false;try{studio=!!window.opener&&(/^\\/studio\\/presentation(?:\\/|$)/.test(window.opener.location.pathname)||sessionStorage.getItem('studio-preview')==='1')}catch{}if(window.top===window&&!studio)document.documentElement.classList.add('photo-module-failed')";
  return html.replace('</head>', () => style+'</head>').replace('<div id="root"></div>', () => root)
    .replace(/<script type="module"([^>]+src="\/assets\/gallery-[\w-]+\.js"[^>]*)>/, (_, attrs) =>
      '<script type="module"' + attrs + ' onerror="' + showLink + '">');
}
