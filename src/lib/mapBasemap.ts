import L from "leaflet";
import { atlasTileSources, mapTileSources } from "./mapTileSources.ts";

// On a non-animated fitBounds Leaflet normally discards the entire grid before
// it knows the destination. Let its normal zoom/viewreset handlers reproject
// overlapping parent/child tiles and prune them as replacements become opaque.
class AtlasTiles extends L.TileLayer {
  override getEvents() {
    const events = super.getEvents!();
    delete events.viewprereset;
    events.zoomend = () => {
      // Avoid oversized city names dominating the pins on a multi-level jump.
      // Only touch fully painted tiles. Leaflet controls incoming tile fades.
      for (const { active, coords, el } of Object.values(this._tiles)) {
        if (!active) continue;
        const scale = this._map.getZoomScale(this._map.getZoom(), coords.z);
        el.style.opacity = scale > 4 ? String(4 / scale) : "1";
      }
    };
    return events;
  }
}

// Distant route jumps can have no overlapping tiles. Keep a faint paper grid
// below both the local Natural Earth chart and the network layers. Leaflet
// positions each square in Web Mercator without any extra image requests.
class AtlasPaper extends L.GridLayer {
  protected override createTile() {
    const tile = document.createElement("div");
    tile.style.background = "linear-gradient(#53615712 1px, transparent 1px), linear-gradient(90deg, #53615712 1px, transparent 1px), #eeeadd";
    tile.style.backgroundSize = "64px 64px";
    return tile;
  }
}

// Shared by the public maps and Studio. A stalled tile request may never emit
// tileerror, so also bound the wait before switching the entire basemap.
export function addMapBasemap(map: L.Map, { interactiveAtlas = false, deferDetail = false } = {}) {
  const sources = interactiveAtlas ? atlasTileSources : mapTileSources;
  const tileTimeout = interactiveAtlas ? 5500 : 10000;
  const pendingTiles = new Map<HTMLElement, number>();
  let detailEnabled = !interactiveAtlas || !deferDetail;
  let sourceIndex = 0;
  let layer: L.TileLayer;
  let overview: L.TileLayer | undefined;
  let switchTimer: number | undefined;

  function clearTile(tile: HTMLElement) {
    window.clearTimeout(pendingTiles.get(tile));
    pendingTiles.delete(tile);
  }

  function clearPending() {
    pendingTiles.forEach((timer) => window.clearTimeout(timer));
    pendingTiles.clear();
    window.clearTimeout(switchTimer);
    switchTimer = undefined;
  }

  function scheduleFallback() {
    if (sourceIndex >= sources.length - 1 || switchTimer !== undefined) return;
    // Leaflet still uses the old layer inside its tileerror callback. Let that
    // callback finish before removing the layer and its internal map reference.
    switchTimer = window.setTimeout(() => {
      clearPending();
      overview?.remove();
      map.removeLayer(layer);
      // Leaflet's remove event unregisters the old layer's map zoom and move handlers.
      layer.off();
      sourceIndex += 1;
      addSource();
    }, 0);
  }

  function enableDetail() {
    if (detailEnabled) return;
    detailEnabled = true;
    layer.addTo(map);
  }

  function watchTiles(tiles: L.TileLayer, overviewOnly = false) {
    if (sourceIndex >= sources.length - 1) return;
    const fallback = () => { if (!overviewOnly || !detailEnabled) scheduleFallback(); };
    tiles.on("tileloadstart", (event: L.TileEvent) => {
      if (overviewOnly && detailEnabled) return;
      clearTile(event.tile);
      pendingTiles.set(event.tile, window.setTimeout(fallback, tileTimeout));
    });
    // Leaflet can cancel requests on zoom without a tileunload event.
    const clear = (event: L.TileEvent) => clearTile(event.tile);
    tiles.on("tileload", clear).on("tileabort", clear).on("tileunload", clear);
    tiles.on("tileerror", fallback);
  }

  function addSource() {
    const source = sources[sourceIndex];
    const TileLayer = interactiveAtlas ? AtlasTiles : L.TileLayer;
    layer = new TileLayer(source.url, {
      attribution: source.attribution,
      maxNativeZoom: source.maxNativeZoom,
      maxZoom: 19,
      referrerPolicy: "strict-origin-when-cross-origin",
      updateWhenZooming: false,
      updateWhenIdle: !interactiveAtlas,
      updateInterval: interactiveAtlas ? 80 : 200,
      keepBuffer: interactiveAtlas ? 4 : 0,
    });
    watchTiles(layer);
    if (interactiveAtlas) {
      // One overview tile covers 4 × 4 detail tiles. Its already-drawn geography
      // stays under newly exposed streets while their full-resolution tiles arrive.
      overview = new AtlasTiles(source.url, {
        className: "atlas-context-layer",
        // These tiles are enlarged fourfold. Keep their labels subdued until
        // the sharp street tiles paint over them.
        opacity: 0.48,
        attribution: source.attribution,
        tileSize: 1024,
        zoomOffset: -2,
        minZoom: 2,
        maxZoom: 19,
        maxNativeZoom: source.maxNativeZoom + 2,
        zIndex: 0,
        keepBuffer: 1,
        updateWhenIdle: false,
        updateWhenZooming: false,
        referrerPolicy: "strict-origin-when-cross-origin",
      });
      watchTiles(overview, true);
      if (!detailEnabled && sourceIndex === sources.length - 1) overview.once("tileerror", enableDetail);
      overview.addTo(map);
    }
    if (detailEnabled) layer.addTo(map);
  }

  if (interactiveAtlas) {
    new AtlasPaper({ className: "atlas-paper", tileSize: 1024, zIndex: -2, keepBuffer: 0, updateWhenZooming: false }).addTo(map);
  }
  map.once("unload", clearPending);
  addSource();

  return enableDetail;
}
