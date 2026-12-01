import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { AtlasHeading } from "./components/AtlasHeading";
import { atlasStart, regionalChart } from "./lib/atlasCharts";
import { adaptCatalog, type CatalogDocuments } from "./lib/galleryContent";
import { buildPhotoStops, getPhotoMapBounds } from "./lib/photoMapData";
import { atlasPinImage } from "./lib/photoMapMarker";

export function atlasPinPreloads(documents: CatalogDocuments) {
  const stops = buildPhotoStops(adaptCatalog("map", documents).photos)
    .filter(stop => stop.coordinateSource !== "fallback");
  return {
    bounds: getPhotoMapBounds(stops),
    pins: stops.map(({ lat, lng, photo }) => ({ lat, lng, image: atlasPinImage(photo) })),
  };
}

function worldPixel([latitude, longitude]: [number, number]) {
  const world = 256 * 2 ** atlasStart.zoom;
  return [(longitude + 180) / 360 * world, (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2 * world];
}

export function atlasDocumentMarkup(chartUrl: string) {
  const [[south, west], [north, east]] = regionalChart.bounds;
  const [left, top] = worldPixel([north, west]);
  const [right, bottom] = worldPixel([south, east]);
  const [x, y] = worldPixel(atlasStart.center);
  return renderToStaticMarkup(<>
    <Header currentSection="map" nativeMenu />
    <main className="atlas-main">
      <article className="map-hub-demo">
        <AtlasHeading mode="photos" />
        <article className="photo-map-experiment photo-map-experiment--compact">
          <section className="map-hub-demo__workspace" aria-label="Photo map">
            <div className="map-hub-demo__map-column map-hub-demo__map-column--photos">
              <div className="map-hub-demo__map-frame"><div className="photo-map-experiment__stage">
                <div className="photo-map-experiment__map-wrap atlas-document-chart">
                  <img src={chartUrl} alt="Regional map of East Asia" decoding="sync" style={{
                    width: right - left, height: bottom - top,
                    left: `calc(50% + ${left - x}px)`, top: `calc(50% + ${top - y}px)`,
                  }} />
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
