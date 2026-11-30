import L from "leaflet";
import { atlasTileSources, mapTileSources } from "./mapTileSources";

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
    layer = L.tileLayer(source.url, {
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
      overview = L.tileLayer(source.url, {
        className: "atlas-context-layer",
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

  map.once("unload", clearPending);
  addSource();

  return enableDetail;
}
