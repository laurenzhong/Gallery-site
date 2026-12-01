import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { atlasFitOptions, atlasZoomOptions, maxClusterRadius } from "../dist-ssr/archive.mjs";

const require = createRequire(import.meta.url);

// Use the same cluster implementation and marker order as the interactive map.
// Only hint covers shared by the narrow and wide initial views.
export async function atlasOverview({ bounds, pins }) {
  if (!pins.length) return { links: "", views: [] };
  const dom = new JSDOM("<div></div>", { runScripts: "outside-only" });
  try {
    const { window } = dom;
    for (const pkg of ["leaflet", "leaflet.markercluster"]) {
      window.eval(await readFile(require.resolve(pkg), "utf8"));
    }
    const L = window.L;
    L.Browser.any3d = true; // Leaflet uses fractional zoom on modern browsers.
    const container = window.document.querySelector("div");
    let size = [1060, 800];
    Object.defineProperties(container, {
      clientWidth: { get: () => size[0] },
      clientHeight: { get: () => size[1] },
    });
    const icon = L.divIcon();
    const map = L.map(container, { ...atlasZoomOptions, trackResize: false, zoomAnimation: false, attributionControl: false, zoomControl: false });
    map.fitBounds(bounds, atlasFitOptions);
    const group = L.markerClusterGroup({ maxClusterRadius, animate: false, iconCreateFunction: () => icon }).addTo(map);
    const markers = pins.map(pin => L.marker([pin.lat, pin.lng], { icon, pin }));
    group.addLayers(markers);

    function coversAt(frame, zoom) {
      size = frame;
      map.invalidateSize({ pan: false });
      map.fitBounds(bounds, atlasFitOptions);
      if (zoom !== undefined) map.setZoom(zoom);
      const covers = new Map();
      for (const marker of markers) {
        const parent = group.getVisibleParent(marker);
        if (!parent || !map.getBounds().contains(parent.getLatLng())) continue;
        const first = parent instanceof L.MarkerCluster ? parent.getAllChildMarkers()[0] : parent;
        const pin = first.options.pin;
        const { lat, lng } = parent.getLatLng();
        covers.set(pin.id, { ...pin, lat, lng, count: parent.getChildCount?.() ?? 1 });
      }
      return covers;
    }
    const narrow = coversAt([300, 440]);
    const wide = coversAt([1060, 800]);
    const typical = coversAt([600, 620]);
    const covers = [...narrow.keys()].filter(id => typical.has(id) && wide.has(id)).slice(0, 2);
    const views = [];
    for (let zoom = atlasZoomOptions.minZoom; zoom <= atlasFitOptions.maxZoom; zoom++) {
      const visible = coversAt([1060, 800], zoom);
      const groups = covers.flatMap(id => visible.get(id) ?? []);
      const previous = views.at(-1);
      if (previous && JSON.stringify(previous.groups) === JSON.stringify(groups)) previous.zooms.push(zoom);
      else views.push({ zooms: [zoom], groups });
    }
    const links = [...new Set(covers.map(id => narrow.get(id).image))].map(src => {
      const link = window.document.createElement("link");
      link.rel = "preload";
      link.setAttribute("as", "image");
      link.setAttribute("href", src);
      return link.outerHTML;
    }).join("");
    map.remove();
    return { bounds, views: covers.length ? views : [], links };
  } finally {
    dom.window.close();
  }
}
