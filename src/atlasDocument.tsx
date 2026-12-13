import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { AtlasHeading } from "./components/AtlasHeading";
import { AtlasPlacePicker } from "./components/AtlasNotes";
import { atlasStart, regionalChart } from "./lib/atlasCharts";
import { adaptCatalog, type CatalogDocuments } from "./lib/galleryContent";
import { buildPhotoStops, getPhotoMapBounds } from "./lib/photoMapData";
import { atlasFitOptions, atlasPinImage, atlasZoomOptions } from "./lib/photoMapMarker";

export function atlasPinPreloads(documents: CatalogDocuments) {
  const stops = buildPhotoStops(adaptCatalog("map", documents).photos)
    .filter(stop => stop.coordinateSource !== "fallback");
  return {
    bounds: getPhotoMapBounds(stops),
    pins: stops.map(({ lat, lng, photo }) => ({
      id: photo.id, lat, lng, image: atlasPinImage(photo), width: photo.width, height: photo.height,
      approximate: photo.coordinateVisibility === "approximate",
    })),
  };
}

function worldPixel([latitude, longitude]: [number, number]) {
  const world = 256 * 2 ** atlasStart.zoom;
  const clamped = Math.max(-85.0511287798, Math.min(85.0511287798, latitude));
  return [(longitude + 180) / 360 * world, (1 - Math.asinh(Math.tan(clamped * Math.PI / 180)) / Math.PI) / 2 * world];
}

type Bounds = [[number, number], [number, number]];
type OverviewGroup = ReturnType<typeof atlasPinPreloads>["pins"][number] & { count: number };
type Overview = { bounds: Bounds; views: { zooms: number[]; groups: OverviewGroup[] }[] };

export function atlasDocumentMarkup(chartUrl: string, overview?: Overview) {
  const [[south, west], [north, east]] = regionalChart.bounds;
  const [left, top] = worldPixel([north, west]);
  const [right, bottom] = worldPixel([south, east]);
  let [x, y] = worldPixel(atlasStart.center);
  let zoomRules = "";
  if (overview?.views.length) {
    const [sw, ne] = overview.bounds.map(worldPixel);
    x = (sw[0] + ne[0]) / 2;
    y = (sw[1] + ne[1]) / 2;
    // Match Leaflet fitBounds, including its tolerance near a zoomSnap threshold.
    for (let z = atlasZoomOptions.minZoom; z <= atlasFitOptions.maxZoom; z += atlasZoomOptions.zoomSnap) {
      const scale = 2 ** (z - atlasStart.zoom);
      const threshold = scale * 2 ** (-atlasZoomOptions.zoomSnap / 200);
      const w = Math.ceil((ne[0] - sw[0]) * threshold + 2 * atlasFitOptions.padding[0]);
      const h = Math.ceil((sw[1] - ne[1]) * threshold + 2 * atlasFitOptions.padding[1]);
      const visibility = overview.views.map((view, i) => `--atlas-view-${i}:${view.zooms.includes(Math.round(z)) ? "block" : "none"}`).join(";");
      const rule = `.atlas-document-layer{--atlas-scale:${scale};${visibility}}`;
      zoomRules += z === atlasZoomOptions.minZoom ? rule : `@container atlas-frame (min-width:${w}px) and (min-height:${h}px){${rule}}`;
    }
  }
  const scaled = (pixels: number) => `calc(${pixels}px * var(--atlas-scale,1))`;
  const offset = (pixels: number) => `calc(50% + ${pixels}px * var(--atlas-scale,1))`;
  return renderToStaticMarkup(<>
    <Header currentSection="map" scrollWithPage="always" nativeMenu />
    <main className="atlas-main">
      <article className="map-hub-demo atlas-v2">
        <AtlasHeading mode="photos" />
        <article className="photo-map-experiment photo-map-experiment--compact">
          <section className="map-hub-demo__workspace" aria-label="Photo map">
            <div className="map-hub-demo__map-column map-hub-demo__map-column--photos">
              {/* Reserve the same toolbar row before Leaflet measures the chart. */}
              <div className="atlas-toolbar">
                <AtlasPlacePicker collections={new Map()} value="" onChange={() => {}} />
                <output className="atlas-visible-count">正在加载照片…</output>
              </div>
              <div className="map-hub-demo__map-frame"><div className="photo-map-experiment__stage">
                <div className="photo-map-experiment__map-wrap atlas-document-chart">
                  {zoomRules && <style>{zoomRules}</style>}
                  <div className="atlas-document-layer" data-bounds={overview?.views.length ? JSON.stringify(overview.bounds) : undefined}>
                    <img src={chartUrl} alt="Regional map of East Asia" decoding="sync" style={{
                      width: scaled(right - left), height: scaled(bottom - top), left: offset(left - x), top: offset(top - y),
                    }} />
                    {overview?.views.map((view, i) => <div key={i} data-atlas-zooms={view.zooms.join(" ")} style={{ display: `var(--atlas-view-${i},none)` }}>{view.groups.map(pin => {
                      const [px, py] = worldPixel([pin.lat, pin.lng]);
                      const scale = Math.min(50 / Math.max(1, pin.width), 40 / Math.max(1, pin.height));
                      return <span key={pin.id} data-lat={pin.lat} data-lng={pin.lng} role="img"
                        aria-label={pin.count === 1 ? "One mapped photograph" : `${pin.count} mapped photographs`}
                        className={`atlas-document-pin atlas-pin${pin.count > 1 ? " atlas-pin--stack" : ""}${pin.approximate ? " atlas-pin--area" : ""}`}
                        style={{ left: offset(px - x), top: offset(py - y) }}>
                        <span className="atlas-pin__frame"><img src={pin.image} alt="" loading="lazy"
                          width={Math.max(1, Math.round(pin.width * scale))} height={Math.max(1, Math.round(pin.height * scale))} />
                          {pin.count > 1 && <b>{pin.count}</b>}</span>
                      </span>;
                    })}</div>)}
                  </div>
                  <a className="atlas-document-credit" href="https://www.naturalearthdata.com/">Natural Earth</a>
                </div>
              </div></div>
            </div>
            <aside className="map-hub-demo__sidebar"><p role="status">Loading the photo archive…</p></aside>
          </section>
        </article>
      </article>
    </main>
  </>);
}
