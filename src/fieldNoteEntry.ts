import { atlasSettings } from "./lib/atlasSettings";
import type { GalleryFeatureDocuments } from "./lib/galleryFeatures";
import { migratedStoryUrl, trailId } from "./lib/routeStoryLinks";
import type { fieldGeometry } from "./routeEntryDocument";
import type { CatalogDocuments } from "./lib/galleryContent";

declare const __FIELD_GEOMETRY__: ReturnType<typeof fieldGeometry>;

function read<T>(id: string) {
  const meta = document.querySelector<HTMLMetaElement>("#" + id);
  if (meta) return window.__entryReads?.get(new URL(meta.content, location.origin).href) as Promise<T | undefined>;
}

function element<K extends keyof HTMLElementTagNameMap>(name: K, text = "") {
  const node = document.createElement(name);
  node.textContent = text;
  return node;
}

function drawRoute(active: number) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "-128 -128 256 256");
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", __FIELD_GEOMETRY__.path);
  line.setAttribute("fill", "none");
  line.setAttribute("stroke", "#385b4f");
  line.setAttribute("stroke-width", "2.5");
  svg.append(line);
  __FIELD_GEOMETRY__.stops.forEach(({ xy }, i) => {
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(xy[0]));
    dot.setAttribute("cy", String(xy[1]));
    dot.setAttribute("r", i === active ? "7" : "4");
    dot.setAttribute("stroke", "#fffef8");
    dot.setAttribute("stroke-width", "2");
    dot.setAttribute("fill", i === active ? "#a43b30" : "#253c33");
    svg.append(dot);
  });
  return svg;
}

async function showFieldNotes() {
  const current = new URL(location.href);
  const url = migratedStoryUrl(current) ?? current;
  const params = url.searchParams;
  const entry = document.getElementById("route-entry");
  if (!entry || window.parent !== window || params.has("feature-draft")) return;
  const map = /^\/map\/?$/.test(url.pathname);
  if (map) {
    if ((params.get("mode") ?? "routes") !== "routes" || !params.has("map-route")) return;
    if (params.get("map-route") !== trailId) return;
  } else if (!/^\/field-notes\/?$/.test(url.pathname) || params.has("photo")) return;
  const settings = read<GalleryFeatureDocuments>("entry-settings");
  const area = params.get("area");
  const catalog = !map && !area ? read<CatalogDocuments>("entry-catalog") : undefined;
  const published = (await settings)?.atlasSettings;
  if (!entry.isConnected || !published) return;
  const atlas = atlasSettings(published);
  if (area) {
    const region = atlas.areas.find(item => item.id === area);
    if (region) entry.querySelector("h1")!.textContent = region.label;
    return;
  }
  if (!published.trail) return;
  const stop = map ? atlas.stations.findIndex(item => item.id === params.get("map-stop")) : Number(params.get("stop"));
  if (map && params.has("map-stop") && stop < 0) return;
  const index = Number.isInteger(stop) && atlas.stations[stop] ? stop : 0;
  const station = atlas.stations[index];
  const { km, elevation, preview } = __FIELD_GEOMETRY__.stops[index];
  const panel = element("div");
  const label = element("p", atlas.trailTitle);
  label.className = "entry-name";
  const chart = entry.querySelector(".entry-chart")!;
  chart.append(drawRoute(index));
  const status = element("span", "正在载入地图…");
  status.setAttribute("role", "status");
  panel.append(label, chart, status);
  const copy = element("article");
  const heading = element("h1", station.localTitle);
  if (station.title !== station.localTitle) heading.append(element("em", station.title));
  const details = "第 " + String(index + 1).padStart(2, "0") + " 站　" + km + " km　·　海拔 " + elevation + " m";
  copy.append(element("small", details), heading, element("p", station.note));
  entry.dataset.station = station.id;
  entry.replaceChildren(panel, copy);

  // A newer selection or missing image defers to the interactive reader.
  // Never issue a request based solely on the build's photo manifest.
  if (!catalog || !preview || window.opener || !station.photo || !preview.src.includes("/" + station.photo + "-")) return;
  const photo = (await catalog)?.photos?.find(item => item.src === preview.src && item.title && item.filename);
  if (!entry.isConnected || !photo) return;
  const image = new Image(photo.width, photo.height);
  image.alt = "";
  image.fetchPriority = "high";
  image.onload = () => { if (entry.isConnected) heading.after(image); };
  image.src = preview.url;
}

void showFieldNotes().catch(() => { /* The regular reader owns retries and error UI. */ });
