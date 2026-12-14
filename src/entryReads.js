// A fetch preload and the subsequent fetch can both transfer the whole
// catalogue in WebKit. Start a single GET and share it through the first mount.
(() => {
  const params = new URLSearchParams(location.search);
  const map = /^\/map\/?$/.test(location.pathname);
  const routes = map && (params.get("mode") === "routes" || (!params.has("mode") && params.has("map-route")));
  const legacy = /^\/map\/route\/?$/.test(location.pathname);
  for (const meta of document.querySelectorAll("meta[data-entry-read]")) {
    if (meta.id === "entry-routes" && !routes) continue;
    if (meta.id === "entry-settings" && legacy && params.get("route") !== "maclehose-section-2") continue;
    const url = new URL(meta.content, location.origin).href;
    const request = fetch(url, { priority: meta.dataset.entryRead }).then(async response => {
      if (response.ok) return (await response.json()).result;
    }).catch(() => undefined);
    (window.__entryReads ??= new Map()).set(url, request);
  }
})();
