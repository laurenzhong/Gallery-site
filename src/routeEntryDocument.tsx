import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "./components/Header";
import { project, extent } from "./components/fieldReader/readerMapLayout";
import { stops, track, km, distanceM, elevationM } from "./components/fieldReader/track";
import { cmsCatalogQuery, cmsMapRoutesQuery, galleryReadQueryUrl } from "./lib/cmsQueries";
import { galleryFeatureQuery } from "./lib/galleryFeatureQuery";
import { galleryAssetBase, sizedImageUrl } from "./lib/imageUrl";
import { illustrations } from "./lib/atlasSettings";
import { galleryImageCdn } from "./lib/galleryImagePaths";
import entryReads from "./entryReads.js?raw";

declare const __PUBLISHED_PRINTS__: Record<string, number[]>;

// The full GPX stays in the interactive reader. Keep each station precisely
// on the simplified line, even when its point falls between samples.
export function fieldGeometry() {
  const points = track.map(project);
  const bounds = extent(points);
  const scale = 220 / Math.max(bounds.width, bounds.height);
  const position = (index: number) => [
    Math.round((points[index].x - bounds.x) * scale),
    Math.round((points[index].y - bounds.y) * scale),
  ];
  const anchors = new Set(stops.map(stop => stop.trackIndex));
  const prints = Object.keys(__PUBLISHED_PRINTS__);
  return {
    path: points.flatMap((_, i) => i % 5 && !anchors.has(i) ? [] : [position(i).join(",")]).join(" "),
    stops: stops.map(({ trackIndex }, i) => {
      const asset = prints.find(name => name.startsWith(illustrations[i] + "-"));
      return {
        xy: position(trackIndex), km: km(distanceM[trackIndex]), elevation: elevationM[trackIndex],
        preview: asset && { src: galleryAssetBase + asset, url: sizedImageUrl(galleryAssetBase + asset, 320) },
      };
    }),
  };
}

const titles = {
  "field-notes": "Field notes", map: "Field atlas", yearbook: "Yearbook",
  "light-clock": "Light Clock", exhibitions: "Exhibitions", exhibition: "Exhibition",
};

export function routeHead(page: keyof typeof titles | "atlas") {
  const field = page === "field-notes";
  const map = page === "map" || page === "atlas" || field;
  const project = import.meta.env.VITE_SANITY_PROJECT_ID;
  const query = (statement: string) => project && galleryReadQueryUrl(project,
    import.meta.env.VITE_SANITY_DATASET ?? "production", statement);
  const catalog = page !== "exhibitions" && query(cmsCatalogQuery(map ? "map" : "archive",
    import.meta.env.VITE_PAGE_CONTENT_MODE !== "stable"));
  const features = map && query(galleryFeatureQuery(["atlasSettings"]));
  return renderToStaticMarkup(<>
    {features && <meta id="entry-settings" data-entry-read="high" content={features} />}
    {catalog && <meta id="entry-catalog" data-entry-read={map ? "auto" : "high"} content={catalog} />}
    {map && <link rel="preconnect" href="https://tile.openstreetmap.de" />}
    {field && <link rel="preconnect" href={galleryImageCdn} />}
    {page === "map" && project && <meta id="entry-routes" data-entry-read="auto" content={query(cmsMapRoutesQuery())} />}
  </>) + (catalog ? "<script>" + entryReads + "</script>" : "");
}

export function routeEntry(page: keyof typeof titles) {
  const map = page === "map" || page === "field-notes";
  const section = map ? "map" : page === "yearbook" ? "archive" : "exhibition";
  const markup = renderToStaticMarkup(<>
    <Header currentSection={section} scrollWithPage="always" nativeMenu />
    <main style={{ marginTop: 0 }}>
      <section id="route-entry" className={map ? "entry-paper" : undefined} aria-busy="true">
        <div className="entry-copy">
          <h1>{titles[page]}</h1>
          <p role="status">正在载入{map ? "地图" : "内容"}…</p>
        </div>
        {map && <div className="entry-chart" aria-hidden="true" />}
      </section>
    </main>
  </>);
  return { title: titles[page], head: routeHead(page), markup };
}
