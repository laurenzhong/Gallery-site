// Public /map has a complete static chart. Start the chart before any modules
// and let the document paint while the interactive map is still downloading.
export function prepareAtlasShell(shell, readCss, head = "") {
  const preload = shell.match(/<link id="atlas-geography-preload"[^>]+href="([^"]+)"[^>]*>/);
  if (!preload) throw new Error("Atlas entry is missing its chart");

  const meta = /<meta (?:charset=|name="viewport")[^>]*>/gi;
  const early = shell.match(meta)?.join("") ?? "";
  const html = shell.replace(preload[0], "").replace(meta, "")
    .replace("<head>", () => "<head>" + early + preload[0] + head)
    .replaceAll('<link rel="modulepreload" crossorigin', '<link rel="modulepreload" fetchpriority="low" crossorigin')
    .replace(/<link rel="stylesheet" crossorigin href="(\/assets\/[\w.-]+\.css)">/g, (link, href) => {
      const css = readCss(href);
      // Relative paths would resolve against the document instead of /assets/.
      if (/<\/style|@import|\burl\((?!\s*["']?(?:[/#]|data:|https?:))/i.test(css)) return link;
      // Vite's dynamic import helper checks link.rel and href. Keep the marker
      // disabled from the start so neither the page nor Vite requests it again.
      return "<style>" + css + "</style>" + link.replace("<link ", "<link disabled ");
    });
  return { html, chart: preload[1] };
}
