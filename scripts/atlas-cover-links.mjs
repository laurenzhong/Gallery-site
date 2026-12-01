import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { atlasFitOptions, atlasZoomOptions, maxClusterRadius } from "../dist-ssr/archive.mjs";

const require = createRequire(import.meta.url);

// Use the same cluster implementation and marker order as the interactive map.
// Only hint covers shared by the narrow and wide initial views.
export async function atlasCoverLinks({ bounds, pins }) {
  if (!pins.length) return "";
  const dom = new JSDOM("<div></div>", { runScripts: "outside-only" });
  try {
    const { window } = dom;
    for (const pkg of ["leaflet", "leaflet.markercluster"]) {
      window.eval(await readFile(require.resolve(pkg), "utf8"));
    }
    const L = window.L;
    L.Browser.any3d = true; // Leaflet uses fractional zoom on modern browsers.
    const container = window.document.querySelector("div");
    let size;
    Object.defineProperties(container, {
      clientWidth: { get: () => size[0] },
      clientHeight: { get: () => size[1] },
    });
    const icon = L.divIcon();
    function coversAt(frame) {
      size = frame;
      const map = L.map(container, { ...atlasZoomOptions, trackResize: false, zoomAnimation: false, attributionControl: false, zoomControl: false });
      map.fitBounds(bounds, atlasFitOptions);
      const group = L.markerClusterGroup({ maxClusterRadius, animate: false, iconCreateFunction: () => icon }).addTo(map);
      const markers = pins.map(({ lat, lng, image }) => L.marker([lat, lng], { icon, image }));
      group.addLayers(markers);
      const covers = new Set();
      for (const marker of markers) {
        const parent = group.getVisibleParent(marker);
        if (!parent || !map.getBounds().contains(parent.getLatLng())) continue;
        const first = parent instanceof L.MarkerCluster ? parent.getAllChildMarkers()[0] : parent;
        covers.add(first.options.image);
      }
      map.remove();
      return covers;
    }
    const narrow = coversAt([300, 440]);
    const wide = coversAt([1060, 800]);
    const typical = coversAt([600, 620]);
    return [...narrow].filter(src => typical.has(src) && wide.has(src)).slice(0, 2).map(src => {
      const link = window.document.createElement("link");
      link.rel = "preload";
      link.setAttribute("as", "image");
      link.setAttribute("href", src);
      return link.outerHTML;
    }).join("");
  } finally {
    dom.window.close();
  }
}
