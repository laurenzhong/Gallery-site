import L from "leaflet";
import { coastalChart, regionalChart } from "./atlasCharts";

const charts = [coastalChart, regionalChart].map(chart => ({ ...chart, bounds: L.latLngBounds(chart.bounds) }));

export function addAtlasGeography(map: L.Map) {
  let active: typeof charts[number] | undefined;
  let layer: L.ImageOverlay | undefined;

  function update() {
    const zoom = map.getZoom();
    const chart = charts.find(item => zoom >= item.minZoom && zoom <= item.maxZoom && item.bounds.intersects(map.getBounds()));
    if (chart === active) return;
    layer?.remove();
    active = chart;
    layer = chart && L.imageOverlay(chart.image, chart.bounds, {
      pane: "tilePane",
      zIndex: -1,
      className: "atlas-geography",
      attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
      alt: "",
    }).addTo(map);
  }

  update();
  map.on("moveend", update);
  map.once("unload", () => map.off("moveend", update));
}
