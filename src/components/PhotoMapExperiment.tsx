import "../styles/photoMap.css";
import "../styles/routeMarkers.css";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import L, { type Map as LeafletMap, type Marker } from "leaflet";
import { BookOpen, LocateFixed, Maximize, Minus, Plus } from "lucide-react";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.css";
import type { Photo } from "../data/photos";
import type { StoryRoute } from "../data/storyRoutes";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { routeStoryHref, useMapRoutes, type PhotoLocationRoute } from "../lib/mapRoutes";
import { buildPhotoStops, getPhotoMapBounds, getPhotoMapInteractionBoundsFromBounds, getPhotoMapRouteBounds, mergePhotoMapBounds } from "../lib/photoMapData";
import { atlasFitOptions, atlasPinImage, atlasZoomOptions, maxClusterRadius, photoMapMarkerMarkup } from "../lib/photoMapMarker";
import { atlasStart } from "../lib/atlasCharts";
import { addAtlasGeography } from "../lib/atlasGeography";
import { addMapBasemap } from "../lib/mapBasemap";
import { enableAtlasGestures } from "../lib/atlasGestures";
import { spaceRouteMarkers } from "../lib/routeMarkers";
import { readAtlasEntry, saveAtlasEntry, type AtlasEntry } from "../lib/atlasHistory";
import { maclehoseSection2 } from "../data/routes/maclehoseSection2";
import { AtlasContext } from "../lib/useGalleryFeatures";

import { AtlasPhotoCard, AtlasRouteCard } from "./AtlasCards";
import { AtlasOverview, AtlasPlacePicker } from "./AtlasNotes";
import { areaPhotos, fieldArea, fieldAreas, photoKey, type FieldArea } from "./fieldReader/locations";
import { km, total } from "./fieldReader/track";
import { resolveRouteStopPhotos } from "../lib/routePhotos";

// Capture the public document's markers before React replaces its root.
function readDocumentOverview() {
  const layer = typeof document !== "undefined" && document.querySelector<HTMLElement>("[data-atlas-entry] .atlas-document-layer[data-bounds]");
  if (!layer) return;
  return {
    bounds: JSON.parse(layer.dataset.bounds!) as L.LatLngBoundsLiteral,
    markers: Array.from(layer.querySelectorAll<HTMLElement>(".atlas-document-pin"), pin => ({
      zooms: pin.parentElement!.dataset.atlasZooms!.split(" ").map(Number),
      position: L.latLng(Number(pin.dataset.lat), Number(pin.dataset.lng)),
      className: pin.className.replace("atlas-document-pin", "").trim(),
      frame: pin.firstElementChild!.cloneNode(true) as HTMLElement,
    })),
  };
}
const documentOverview = readDocumentOverview();

// Leaflet drops its sub-pixel centre every time invalidateSize runs, even
// when the container hasn't changed. Keep the original camera on return.
function syncMapSize(map: LeafletMap) {
  const { clientWidth, clientHeight } = map.getContainer();
  const size = map.getSize();
  if (size.x !== clientWidth || size.y !== clientHeight) map.invalidateSize({ pan: false });
}

function expandedPhotoPositions(count: number, center: L.Point) {
  // Place pairs on opposite sides. A golden-angle spiral spreads larger groups
  // around the pin, with the radius growing as more prints are added.
  const angleStep = count === 2 ? Math.PI : Math.PI * (3 - Math.sqrt(5));
  const firstRadius = 74;
  const squaredRadiusStep = 2300;

  return Array.from({ length: count }, (_, index) => {
    const angle = Math.PI + index * angleStep;
    const radius = Math.sqrt(firstRadius ** 2 + index * squaredRadiusStep);
    return L.point(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle)).round();
  });
}

function printIcon(photo: Photo, count?: number) {
  const frame = document.createElement("span");
  frame.className = "atlas-pin__frame";
  const img = document.createElement("img");
  img.loading = "lazy";
  img.decoding = "async";
  img.src = atlasPinImage(photo);
  img.alt = "";
  const scale = Math.min(50 / Math.max(1, photo.width), 40 / Math.max(1, photo.height));
  img.style.width = `${Math.max(1, Math.round(photo.width * scale))}px`;
  img.style.height = `${Math.max(1, Math.round(photo.height * scale))}px`;
  frame.append(img);
  if (count) {
    frame.setAttribute("aria-label", `展开 ${count} 张照片`);
    const badge = document.createElement("b");
    badge.textContent = String(count);
    frame.append(badge);
  }
  return L.divIcon({
    className: `atlas-pin${count ? " atlas-pin--stack" : ""}${photo.coordinateVisibility === "approximate" ? " atlas-pin--area" : ""}`,
    html: frame, iconSize: [54, 55], iconAnchor: [27, 55],
  });
}

type PhotoMapExperimentProps = {
  photos: Photo[];
  onOpen: (index: number, photos?: Photo[]) => void;
  compact?: boolean;
  atlas?: boolean;
  showRoutesOnly?: boolean;
  publishedDataStatus?: "loading" | "error";
};

function routeLabel(route: Pick<StoryRoute, "title" | "titleEmphasis">) {
  return `${route.title}${route.titleEmphasis ? ` ${route.titleEmphasis}` : ""}`;
}

function updateMapQuery(values: Record<string, string | null>) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  for (const [name, value] of Object.entries(values)) {
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  window.history.replaceState(window.history.state, "", url);
}

export function PhotoMapExperiment(props: PhotoMapExperimentProps) {
  const routes = useMapRoutes(props.atlas);
  return <PhotoMapCanvas {...props} routes={routes} />;
}

export function PhotoMapCanvas({ photos, onOpen, compact = false, atlas = false, showRoutesOnly = false, publishedDataStatus, routes: publishedRoutes, photoLocations: locations, viewedPhotoId, restoredPhotoId, routeStatus, onRetryRoutes, onRouteFocus }: PhotoMapExperimentProps & {
  routes: StoryRoute[];
  photoLocations?: PhotoLocationRoute[];
  viewedPhotoId?: string;
  restoredPhotoId?: string;
  routeStatus?: "loading" | "ready" | "error";
  onRetryRoutes?: () => void;
  onRouteFocus?: () => void;
}) {
  const { trailTitle, trailAvailable, stations } = useContext(AtlasContext);
  const routes = useMemo(() => atlas && !trailAvailable
    ? publishedRoutes.filter(route => route.id !== maclehoseSection2.id)
    : publishedRoutes, [atlas, publishedRoutes, trailAvailable]);
  const photoLocations = locations ?? routes;
  const mapElement = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const enableDetailTiles = useRef<(() => void) | null>(null);
  const markerLayerRef = useRef<L.MarkerClusterGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocationLayerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, Marker>>(new Map());
  const [activeIndex, setActiveIndex] = useState(0);
  const [saved] = useState(() => atlas ? readAtlasEntry() : undefined);
  const [atlasPhotoId, setAtlasPhotoId] = useState<string | null>(saved?.photoId ?? null);
  const [region, setRegion] = useState<FieldArea | "">(saved?.region ?? "");
  const [linkedPhoto, setLinkedPhoto] = useState(() => atlas && !saved
    ? new URLSearchParams(window.location.search).get("map-photo") : null);
  const [groupIds, setGroupIds] = useState<string[]>(saved?.groupIds ?? []);
  const [visiblePhotoCount, setVisiblePhotoCount] = useState(0);
  const [gestureHint, setGestureHint] = useState<"touch" | "wheel" | null>(null);
  const markerPhotos = useRef(new WeakMap<Marker, Photo>());
  const selectedAtlasMarker = useRef<Marker | null>(null);
  const [requestedArea, setRequestedArea] = useState(() => new URLSearchParams(window.location.search).get("place"));
  // An untouched route view defaults to its first walk. Null means the visitor chose the overview.
  const [requestedRouteId, setRequestedRouteId] = useState<string | null | undefined>(() =>
    new URLSearchParams(window.location.search).get("map-route") ?? (saved?.walk?.id === null ? null : undefined),
  );
  const [requestedStopId, setRequestedStopId] = useState(() => new URLSearchParams(window.location.search).get("map-stop"));
  const [locationStatus, setLocationStatus] = useState<"idle" | "locating" | "found" | "error">("idle");
  const selectedRoute = atlas && showRoutesOnly && requestedRouteId === undefined
    ? routes[0]
    : routes.find((route) => route.id === requestedRouteId);
  const selectedRouteId = selectedRoute?.id ?? null;
  const matchedStop = selectedRoute?.stops.findIndex((stop) => stop.id === requestedStopId) ?? -1;
  const routeStopIndex = atlas && selectedRouteId === maclehoseSection2.id
    ? Math.max(0, matchedStop) : matchedStop;
  const baseStops = useMemo(() => buildPhotoStops(photos), [photos]);
  const routePhotoStops = useMemo(() => {
    const photoById = new Map<string, Photo>();
    const baseStopById = new Map(baseStops.map((stop) => [stop.photo.id, stop]));
    photos.forEach((photo) => {
      photoById.set(photo.id, photo);
      if (photo.legacyId) photoById.set(photo.legacyId, photo);
    });
    const attached = new Map<string, { lat: number; lng: number; note: string }>();
    photoLocations.forEach((route) => route.stops.forEach((stop) => {
      if (route.photoSelection === "gps") return;
      stop.photoIds?.forEach((photoId) => {
        if (attached.has(photoId)) return;
        const photo = photoById.get(photoId);
        // A route attachment must not move a photo that already has EXIF or
        // CMS coordinates. Route stops only provide a position for otherwise
        // unlocated photos.
        if (!photo || (photo.coordinateVisibility && photo.coordinateVisibility !== "exact") || baseStopById.get(photo.id)?.coordinateSource === "gps") return;
        attached.set(photoId, { lat: stop.coordinate[0], lng: stop.coordinate[1], note: `${routeLabel(route)} · ${stop.title}` });
      });
    }));
    return new Map(Array.from(attached.entries()).flatMap(([photoId, position]) => {
      const photo = photoById.get(photoId);
      return photo ? [[photo.id, { photo, ...position, area: photo.category, coordinateSource: "route" as const }]] : [];
    }));
  }, [baseStops, photos, photoLocations]);
  const stops = useMemo(() => baseStops.map((stop) => routePhotoStops.get(stop.photo.id) ?? stop), [baseStops, routePhotoStops]);
  const photoBounds = useMemo(() => getPhotoMapBounds(stops), [stops]);
  const routeBounds = useMemo(() => getPhotoMapRouteBounds(routes), [routes]);
  const hasLocatedPhotos = stops.some(stop => stop.coordinateSource !== "fallback");
  const allBounds = useMemo(() => !routes.length ? photoBounds : !hasLocatedPhotos ? routeBounds
    : mergePhotoMapBounds(photoBounds, routeBounds), [hasLocatedPhotos, photoBounds, routeBounds, routes.length]);
  const visibleBounds = showRoutesOnly ? routeBounds : atlas ? photoBounds : allBounds;
  const interactionBounds = useMemo(() => getPhotoMapInteractionBoundsFromBounds(visibleBounds), [visibleBounds]);
  const areas = useMemo(() => ["All places", ...Array.from(new Set(stops.map((stop) => stop.area)))], [stops]);
  const selectedArea = requestedArea && areas.includes(requestedArea) ? requestedArea : "All places";
  const collections = useMemo(() => {
    const groups = new Map<FieldArea, Photo[]>();
    if (atlas) {
      for (const key of Object.keys(fieldAreas) as FieldArea[]) {
        const group = areaPhotos(photos, key);
        if (group.length) groups.set(key, group);
      }
    }
    return groups;
  }, [atlas, photos]);
  const regionalPhotos = region && collections.get(region);
  const filteredStops = useMemo(() => regionalPhotos
    ? stops.filter(stop => regionalPhotos.includes(stop.photo))
    : stops.filter(stop => selectedArea === "All places" || stop.area === selectedArea),
  [regionalPhotos, selectedArea, stops]);
  const atlasStops = useMemo(() => filteredStops.filter(stop => stop.coordinateSource !== "fallback"), [filteredStops]);
  const groupStops = useMemo(() => {
    if (!groupIds.length) return [];
    const byId = new Map(atlasStops.map(stop => [stop.photo.id, stop]));
    for (const stop of atlasStops) {
      if (stop.photo.legacyId) byId.set(stop.photo.legacyId, stop);
    }
    return groupIds.flatMap(id => byId.get(id) ?? []);
  }, [atlasStops, groupIds]);
  const groupPhotos = useMemo(() => groupStops.map(stop => stop.photo), [groupStops]);
  const printIndex = groupStops.findIndex(({ photo }) => photo.id === atlasPhotoId || (atlasPhotoId !== null && photo.legacyId === atlasPhotoId));
  const atlasStop = groupStops[printIndex];
  const selectPrint = useCallback((index: number, mapHeight?: number) => {
    const next = groupStops[index];
    if (!next) return;
    setAtlasPhotoId(next.photo.id);
    const map = mapRef.current;
    if (!map) return;
    const rect = map.getContainer().getBoundingClientRect();
    const narrow = window.innerWidth <= 980;
    const hiddenTop = mapHeight === undefined ? -rect.top : rect.height - mapHeight;
    const top = narrow ? Math.min(rect.height * .66, 72 + Math.max(0, hiddenTop)) : 72;
    const bottom = narrow && !mapHeight && rect.bottom > window.innerHeight - 100 ? Math.min(rect.height * .32, 115) : 42;
    map.panInside([next.lat, next.lng], { paddingTopLeft: [40, top], paddingBottomRight: [78, bottom], animate: false });
  }, [groupStops]);
  const restoredPrint = useRef(showRoutesOnly ? undefined : restoredPhotoId);
  useEffect(() => {
    const id = viewedPhotoId ?? restoredPrint.current;
    if (!id || showRoutesOnly || !groupPhotos.length) return;
    restoredPrint.current = undefined;
    if (id !== atlasPhotoId) selectPrint(groupPhotos.findIndex(photo => photo.id === id));
  }, [atlasPhotoId, groupPhotos, selectPrint, showRoutesOnly, viewedPhotoId]);
  const routePhotos = useMemo(() => atlas && showRoutesOnly && selectedRoute
    ? resolveRouteStopPhotos(selectedRoute, photos) : [], [atlas, showRoutesOnly, selectedRoute, photos]);
  const stopPhotos = useMemo(() => {
    const attached = routePhotos[routeStopIndex] ?? [];
    if (!showRoutesOnly || selectedRoute?.id !== maclehoseSection2.id) return attached;
    const station = stations.find(item => item.id === selectedRoute.stops[routeStopIndex]?.id);
    const cover = station?.photo && photos.find(photo => photoKey(photo) === station.photo);
    return cover ? [cover, ...attached.filter(photo => photoKey(photo) !== photoKey(cover))] : attached;
  }, [photos, routePhotos, routeStopIndex, selectedRoute, showRoutesOnly, stations]);
  const activeStop = stops[activeIndex] ?? stops[0];
  const lastAtlasView = useRef<AtlasEntry["photos"]>(saved?.photos);
  const lastRouteView = useRef<AtlasEntry["walk"]>(saved?.walk);
  const previousActiveIdRef = useRef<string | undefined>(activeStop?.photo.id);
  const previousStopsRef = useRef(stops);
  const gpsCount = useMemo(() => stops.filter((stop) => stop.coordinateSource === "gps").length, [stops]);
  const unlocatedCount = useMemo(() => stops.filter((stop) => stop.coordinateSource === "fallback").length, [stops]);

  const selectArea = useCallback((area: string) => {
    const place = area === "All places" ? null : area;
    setRequestedArea(place);
    updateMapQuery({ place });
  }, []);

  const selectRoute = useCallback((routeId: string | null, stopId: string | null = null) => {
    if (routeId) onRouteFocus?.();
    setRequestedRouteId(routeId);
    setRequestedStopId(stopId);
    updateMapQuery({ "map-route": routeId, "map-stop": stopId });
  }, [onRouteFocus]);

  function closePrint() {
    setGroupIds([]);
    setAtlasPhotoId(null);
    const node = mapElement.current;
    if (node && node.getBoundingClientRect().top < 0) {
      const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
      if (window.innerWidth <= 760) window.scrollTo({ top: 0, behavior });
      else node.closest(".map-hub-demo__map-column")?.scrollIntoView({ block: "start", behavior });
    }
    node?.focus({ preventScroll: true });
  }

  function chooseRegion(key: FieldArea | "") {
    const group = key && collections.get(key);
    setRegion(key);
    if (requestedArea) selectArea("All places");
    if (!group) {
      setGroupIds([]);
      setAtlasPhotoId(null);
      mapRef.current?.fitBounds(photoBounds, atlasFitOptions);
      return;
    }
    setGroupIds(group.map(photo => photo.id));
    setAtlasPhotoId(group[0].id);
    mapRef.current?.fitBounds(group.map(photo => [photo.latitude!, photo.longitude!] as [number, number]), {
      paddingTopLeft: [44, 72], paddingBottomRight: [76, window.innerWidth <= 980 ? 106 : 40],
      maxZoom: 16, animate: false,
    });
  }

  useLayoutEffect(() => {
    const mapNode = mapElement.current;
    if (!mapNode || mapRef.current) return undefined;

    const regionalStart = atlas && document.getElementById("root")?.hasAttribute("data-atlas-entry");
    const animate = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    const map = L.map(mapNode, {
      zoomAnimation: animate,
      fadeAnimation: animate,
      zoomControl: false,
      attributionControl: true,
      center: regionalStart ? atlasStart.center : [28.282375, 121.62319],
      zoom: regionalStart ? atlasStart.zoom : 9,
      ...atlasZoomOptions,
      maxBoundsViscosity: 0.75,
    });

    if (regionalStart && documentOverview) map.fitBounds(documentOverview.bounds, atlasFitOptions);
    mapRef.current = map;
    const removeGestures = atlas ? enableAtlasGestures(map, setGestureHint) : undefined;
    function clusterCover(cluster: L.MarkerCluster) {
      const members = cluster.getAllChildMarkers();
      const selected = selectedAtlasMarker.current;
      const cover = selected && members.includes(selected) ? selected : members[0];
      return markerPhotos.current.get(cover);
    }
    markerLayerRef.current = L.markerClusterGroup({
      maxClusterRadius,
      // Let Leaflet animate the map without the cluster plugin's synchronous
      // layout pass for moving every thumbnail between its old and new parent.
      animate: !atlas && animate,
      spiderfyOnMaxZoom: true,
      spiderfyShapePositions: atlas ? expandedPhotoPositions : undefined,
      spiderfyDistanceMultiplier: 1.35,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: !atlas,
      chunkedLoading: true,
      iconCreateFunction: (cluster) => {
        if (atlas) {
          const cover = clusterCover(cluster);
          if (cover) return printIcon(cover, cluster.getChildCount());
        }
        return L.divIcon({
          className: "photo-map-cluster",
          html: `<span>${cluster.getChildCount()}</span>`,
          iconSize: [42, 42],
          iconAnchor: [21, 21],
        });
      },
    }).addTo(map);
    if (atlas) {
      markerLayerRef.current.on("clusterkeydown", event => {
        const key = (event as L.LeafletKeyboardEvent).originalEvent;
        if (key.key !== " ") return;
        key.preventDefault();
        event.layer.getElement()?.click();
      });
      markerLayerRef.current.on("clusterclick clusterkeypress", event => {
        if (event.type === "clusterkeypress" && (event as L.LeafletKeyboardEvent).originalEvent.key !== "Enter") return;
        const cluster: L.MarkerCluster = event.layer;
        const cover = clusterCover(cluster);
        if (!cover) return;
        const children = cluster.getAllChildMarkers();
        // Leaflet has already fanned out coincident markers. For other groups
        // leave space for the count, pin frames and any below-fold preview.
        if (children.every(child => !child.getElement())) {
          const rect = mapNode.getBoundingClientRect();
          const behindPreview = rect.width < 780 && window.innerWidth <= 980
            ? Math.max(0, rect.bottom - window.innerHeight + 120) : 0;
          const bottom = Math.max(42, Math.min(rect.height * .45, behindPreview));
          const right = rect.width < 480 ? 94 : 42;
          const room = map.getBoundsZoom(cluster.getBounds(), false, L.point(42 + right, 104 + bottom));
          cluster.zoomToBounds(room > map.getZoom() ? {
            paddingTopLeft: [42, 104], paddingBottomRight: [right, bottom], animate,
          } : { animate });
        }
        const members = children.flatMap(marker => {
          const photo = markerPhotos.current.get(marker);
          return photo ? [photo] : [];
        });
        const rest = members.filter(photo => photo.id !== cover.id);
        setGroupIds([cover.id, ...rest.map(photo => photo.id)]);
        setAtlasPhotoId(cover.id);
        // Warm only a few small pins while the cluster is opening.
        for (const photo of rest.slice(0, 4)) {
          const image = new Image();
          image.fetchPriority = "low";
          image.src = atlasPinImage(photo);
        }
      });
    }
    if (atlas) map.attributionControl.setPrefix(false);
    if (atlas) L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    userLocationLayerRef.current = L.layerGroup().addTo(map);
    const mapFrame = requestAnimationFrame(() => syncMapSize(map));
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => syncMapSize(map));
    resizeObserver?.observe(mapNode);
    const markers = markersRef.current;

    return () => {
      resizeObserver?.disconnect();
      cancelAnimationFrame(mapFrame);
      markers.clear();
      removeGestures?.();
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      routeLayerRef.current = null;
      userLocationLayerRef.current = null;
    };
  }, [atlas]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const handleFound = (event: L.LocationEvent) => {
      const layer = userLocationLayerRef.current;
      if (!layer) return;
      layer.clearLayers();
      L.circleMarker(event.latlng, { radius: 7, color: "#fff8eb", weight: 2, fillColor: "#315d5a", fillOpacity: 1 }).addTo(layer);
      if (event.accuracy > 0) L.circle(event.latlng, { radius: event.accuracy, color: "#315d5a", weight: 1, fillColor: "#315d5a", fillOpacity: 0.12 }).addTo(layer);
      map.setMaxBounds(L.latLngBounds([-85, -180], [85, 180]));
      map.flyTo(event.latlng, Math.max(map.getZoom(), 12), { duration: 0.65, animate: map.options.zoomAnimation });
      setLocationStatus("found");
    };
    const handleError = () => setLocationStatus("error");
    map.on("locationfound", handleFound);
    map.on("locationerror", handleError);
    return () => { map.off("locationfound", handleFound); map.off("locationerror", handleError); };
  }, []);

  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncMapSize(map);
    if (atlas && !showRoutesOnly) {
      const previous = lastAtlasView.current;
      if (previous) {
        // Data arriving after a drag or zoom must not pull the visitor back.
        const limits = L.latLngBounds(interactionBounds);
        // The temporary Hong Kong extent during loading is narrower than a
        // phone's restored view. Applying it would shift the saved centre.
        map.setMaxBounds(hasLocatedPhotos && limits.contains(previous.center) ? limits : L.latLngBounds([]));
        if (map.getZoom() !== previous.zoom || !map.getCenter().equals(previous.center)) {
          map.setView(previous.center, previous.zoom, { animate: false });
        }
      } else if (hasLocatedPhotos || (!publishedDataStatus && routes.length)) {
        map.setMaxBounds(interactionBounds);
        map.fitBounds(visibleBounds, atlasFitOptions);
      }
      const remember = () => {
        const { lat, lng } = map.getCenter();
        lastAtlasView.current = { center: [lat, lng], zoom: map.getZoom() };
      };
      if (!publishedDataStatus && hasLocatedPhotos) remember();
      map.on("moveend", remember);
      return () => { map.off("moveend", remember); };
    }
    if (atlas && !routes.length) return;
    if (atlas && showRoutesOnly) map.setMaxBounds(L.latLngBounds([]));
    else map.setMaxBounds(interactionBounds);
    const previous = lastRouteView.current;
    if (atlas && previous && previous.id === selectedRouteId) map.setView(previous.center, previous.zoom, { animate: false });
    else map.fitBounds(selectedRoute?.bounds ?? visibleBounds, { padding: [40, 40], maxZoom: selectedRoute ? 14 : 11, animate: false });
    if (atlas && showRoutesOnly) {
      map.setMaxBounds(interactionBounds);
      const remember = () => {
        const { lat, lng } = map.getCenter();
        lastRouteView.current = { center: [lat, lng], zoom: map.getZoom(), id: selectedRouteId };
      };
      remember();
      map.on("moveend", remember);
      return () => { map.off("moveend", remember); };
    }
  }, [atlas, hasLocatedPhotos, interactionBounds, publishedDataStatus, routes.length, selectedRoute, selectedRouteId, showRoutesOnly, visibleBounds]);

  // A link from the reader identifies a published image, never raw coordinates.
  // Resolve it only once, so a subsequent catalogue update cannot undo a pan.
  useLayoutEffect(() => {
    if (!linkedPhoto || showRoutesOnly || publishedDataStatus) return;
    const target = atlasStops.findLast(stop => photoKey(stop.photo) === linkedPhoto && fieldArea(stop.photo));
    setLinkedPhoto(null);
    const area = target && fieldArea(target.photo);
    if (!target || !area) return;
    const group = collections.get(area);
    if (!group) return;
    setRegion(area);
    setGroupIds(group.map(photo => photo.id));
    setAtlasPhotoId(target.photo.id);
    mapRef.current?.setView([target.lat, target.lng], 15, { animate: false });
  }, [linkedPhoto, atlasStops, collections, publishedDataStatus, showRoutesOnly]);

  useEffect(() => {
    const map = mapRef.current;
    if (!atlas || !map || linkedPhoto || publishedDataStatus || viewedPhotoId) return;
    const key = atlasStop && fieldArea(atlasStop.photo) ? photoKey(atlasStop.photo) : null;
    // Never persist the visitor's own location. Rehydrate only the catalogue IDs.
    const save = () => {
      if (showRoutesOnly && !routes.length) return;
      const { lat, lng } = map.getCenter();
      const view = { center: [lat, lng] as [number, number], zoom: map.getZoom() };
      saveAtlasEntry({
        photoId: atlasPhotoId, groupIds, region,
        photos: locationStatus === "idle" ? (showRoutesOnly ? lastAtlasView.current : view) : undefined,
        walk: locationStatus === "idle" ? (showRoutesOnly ? { ...view, id: selectedRouteId } : lastRouteView.current) : undefined,
      }, showRoutesOnly ? null : key);
    };
    save();
    map.on("moveend", save);
    return () => { map.off("moveend", save); };
  }, [atlas, atlasStop, atlasPhotoId, groupIds, region, locationStatus, linkedPhoto, publishedDataStatus, showRoutesOnly, selectedRouteId, viewedPhotoId, routes.length]);

  // Keep the document pins geographically anchored while the catalogue loads,
  // including when the visitor pans the interactive map during that wait.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map || !atlas || showRoutesOnly || publishedDataStatus !== "loading" || !documentOverview) return;
    const layer = L.layerGroup().addTo(map);
    const markers = documentOverview.markers;
    const refresh = () => {
      layer.clearLayers();
      for (const { zooms, position, className, frame } of markers) {
        if (!zooms.includes(Math.round(map.getZoom()))) continue;
        const icon = L.divIcon({ className, html: frame.cloneNode(true) as HTMLElement, iconSize: [54, 55], iconAnchor: [27, 55] });
        L.marker(position, { icon, interactive: false, keyboard: false }).addTo(layer);
      }
    };
    refresh();
    map.on("zoomend", refresh);
    return () => { map.off("zoomend", refresh); layer.remove(); };
  }, [atlas, publishedDataStatus, showRoutesOnly]);

  // Prefetching street tiles at a provisional zoom competes with the published
  // photo catalogue. The overview remains usable while that catalogue arrives.
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (atlas) addAtlasGeography(map);
    const enable = addMapBasemap(map, { interactiveAtlas: atlas, deferDetail: atlas });
    enableDetailTiles.current = enable;
    map.on("dragend zoomend", enable);
    return () => {
      map.off("dragend zoomend", enable);
      enableDetailTiles.current = null;
    };
  }, [atlas]);

  useEffect(() => {
    if (publishedDataStatus !== "loading" || (showRoutesOnly && routes.length)) enableDetailTiles.current?.();
  }, [atlas, publishedDataStatus, showRoutesOnly, routes.length]);

  useLayoutEffect(() => {
    const map = mapRef.current;
    if (!atlas || showRoutesOnly || !map) return;
    const updateVisibleCount = () => {
      const bounds = map.getBounds();
      setVisiblePhotoCount(atlasStops.filter(({ lat, lng }) => bounds.contains([lat, lng])).length);
    };
    updateVisibleCount();
    map.on("moveend resize", updateVisibleCount);
    return () => { map.off("moveend resize", updateVisibleCount); };
  }, [atlas, atlasStops, showRoutesOnly]);

  useEffect(() => {
    const routeLayer = routeLayerRef.current;
    const map = mapRef.current;
    if (!routeLayer || !map) return;

    const refocusStation = document.activeElement?.matches(".atlas-station:focus-visible");
    routeLayer.clearLayers();
    if (atlas && !showRoutesOnly) return;
    const stations: Marker[] = [];
    routes.forEach((route, routeIndex) => {
      const color = route.color ?? ["#a1493e", "#315d5a", "#78613d", "#5d4e78", "#3f6880", "#8b5e54"][routeIndex % 6];
      const line = L.polyline(route.track, {
        color,
        weight: selectedRouteId === route.id ? 5 : 3,
        opacity: selectedRouteId && selectedRouteId !== route.id ? 0.36 : 0.88,
        lineCap: "round",
        lineJoin: "round",
      });
      line.bindTooltip(routeLabel(route), { sticky: true, direction: "top", className: "photo-map-route-tooltip" });
      line.on("click", () => selectRoute(route.id));
      line.addTo(routeLayer);

      const start = L.circleMarker(route.track[0] ?? route.bounds[0], { radius: 5, color, fillColor: "#f3eee4", fillOpacity: 1, weight: 2 });
      const finish = L.circleMarker(route.track[route.track.length - 1] ?? route.bounds[1], { radius: 5, color, fillColor: color, fillOpacity: 1, weight: 2 });
      start.bindTooltip(`${routeLabel(route)} · start`);
      finish.bindTooltip(`${routeLabel(route)} · finish`);
      start.addTo(routeLayer);
      finish.addTo(routeLayer);
      route.stops.forEach((stop, stopIndex) => {
        if (atlas && showRoutesOnly && route.id === selectedRouteId) {
          const selected = stopIndex === routeStopIndex;
          const marker = L.marker(stop.coordinate, {
            icon: L.divIcon({
              className: `atlas-station${selected ? " is-selected" : ""}`,
              html: `<span>${stopIndex + 1}</span>`,
              iconSize: [28, 28], iconAnchor: [14, 14],
            }),
            title: stop.title,
            zIndexOffset: selected ? 500 : 0,
          });
          const choose = () => selectRoute(route.id, stop.id);
          marker.on("click", choose).on("keydown", event => {
            if (event.originalEvent.key === "Enter" || event.originalEvent.key === " ") {
              event.originalEvent.preventDefault();
              choose();
            }
          }).addTo(routeLayer);
          stations.push(marker);
          const element = marker.getElement();
          element?.setAttribute("aria-label", `${stopIndex + 1} · ${stop.localTitle || stop.title}`);
          element?.setAttribute("aria-pressed", String(selected));
          if (selected && refocusStation) element?.focus({ preventScroll: true });
          return;
        }
        const stopMarker = L.circleMarker(stop.coordinate, {
          radius: 3.5,
          color,
          fillColor: "#f3eee4",
          fillOpacity: 1,
          weight: 1.5,
        });
        stopMarker.bindTooltip(`${routeLabel(route)} · ${String(stopIndex + 1).padStart(2, "0")} ${stop.title}`, { direction: "top" });
        stopMarker.on("click", () => selectRoute(route.id, atlas ? stop.id : null));
        stopMarker.addTo(routeLayer);
      });
    });
    if (stations.length) return spaceRouteMarkers(map, stations);
  }, [atlas, routeStopIndex, routes, selectRoute, selectedRouteId, showRoutesOnly]);

  useLayoutEffect(() => {
    const markerLayer = markerLayerRef.current;
    if (!markerLayer) return;

    markerLayer.clearLayers();
    markersRef.current.clear();
    const nextMarkers: Marker[] = [];
    filteredStops.filter((stop) => !showRoutesOnly && stop.coordinateSource !== "fallback").forEach((stop) => {
      const isLandscape = stop.photo.width > stop.photo.height * 1.15;
      const iconWidth = isLandscape ? 78 : 52;
      const marker = L.marker([stop.lat, stop.lng], {
        icon: atlas ? printIcon(stop.photo) : L.divIcon({
          className: "photo-map-marker-shell",
          html: photoMapMarkerMarkup(stop.photo, false, stop.photo.mapSrc ?? sizedImageUrl(stop.photo.src, 180, 72)),
          iconSize: [iconWidth, 70],
          iconAnchor: [iconWidth / 2, 64],
        }),
        keyboard: true,
        title: [stop.photo.spot || stop.photo.place, stop.photo.title].filter(Boolean).join(" / "),
      });
      const pick = () => {
        if (atlas) {
          setGroupIds(ids => ids.includes(stop.photo.id) ? ids : [stop.photo.id]);
          setAtlasPhotoId(stop.photo.id);
        } else {
          setActiveIndex(stops.indexOf(stop));
        }
      };
      markerPhotos.current.set(marker, stop.photo);
      marker.on("click", pick);
      marker.on("keydown", (event) => {
        if (event.originalEvent.key === "Enter" || event.originalEvent.key === " ") {
          event.originalEvent.preventDefault();
          pick();
        }
      });
      nextMarkers.push(marker);
      markersRef.current.set(stop.photo.id, marker);
    });
    markerLayer.addLayers(nextMarkers);
  }, [atlas, filteredStops, showRoutesOnly, stops]);

  useEffect(() => {
    if (atlas) {
      const marker = atlasStop && markersRef.current.get(atlasStop.photo.id);
      const layer = markerLayerRef.current;
      const map = mapRef.current;
      if (!layer || !map) return;
      const previous = selectedAtlasMarker.current;
      selectedAtlasMarker.current = marker ?? null;
      const changed = [previous, marker].filter((m): m is Marker => !!m && layer.hasLayer(m));
      if (changed.length) layer.refreshClusters(changed);
      if (!marker) return;
      let element: HTMLElement | undefined;
      const highlight = () => {
        element?.classList.remove("is-selected");
        element = layer.getVisibleParent(marker)?.getElement() ?? undefined;
        element?.classList.add("is-selected");
      };
      highlight();
      map.on("zoomend moveend", highlight);
      layer.on("animationend spiderfied unspiderfied", highlight);
      return () => {
        element?.classList.remove("is-selected");
        map.off("zoomend moveend", highlight);
        layer.off("animationend spiderfied unspiderfied", highlight);
      };
    }
    markersRef.current.forEach((marker, photoId) => {
      const markerElement = marker.getElement();
      markerElement?.querySelector(".photo-map-marker")?.classList.toggle(
        "is-active",
        stops[activeIndex]?.photo.id === photoId,
      );
    });
  }, [activeIndex, atlas, atlasStop, showRoutesOnly, stops]);

  useEffect(() => {
    if (selectedArea === "All places" || !activeStop || filteredStops.some((stop) => stop.photo.id === activeStop.photo.id)) return;
    const nextIndex = stops.findIndex((stop) => stop.photo.id === filteredStops[0]?.photo.id);
    setActiveIndex(nextIndex >= 0 ? nextIndex : 0);
  }, [activeStop, filteredStops, selectedArea, stops]);

  useEffect(() => {
    const map = mapRef.current;
    if (atlas || showRoutesOnly || !map || !activeStop || activeStop.coordinateSource === "fallback") return;
    const dataChanged = previousStopsRef.current !== stops;
    previousStopsRef.current = stops;
    if (dataChanged) {
      previousActiveIdRef.current = activeStop.photo.id;
      return;
    }
    if (previousActiveIdRef.current === activeStop.photo.id) return;
    previousActiveIdRef.current = activeStop.photo.id;
    map.flyTo([activeStop.lat, activeStop.lng], Math.max(map.getZoom(), 10.5), { duration: 0.65, animate: map.options.zoomAnimation });
  }, [activeStop, atlas, showRoutesOnly, stops]);

  useEffect(() => {
    const map = mapRef.current;
    if (!atlas || showRoutesOnly || !map || atlasStop?.photo.coordinateVisibility !== "approximate") return;
    // Public coordinates are rounded to hundredths of a degree. Show their rounding cell.
    const { lat, lng } = atlasStop;
    const region = L.rectangle([[lat - 0.005, lng - 0.005], [lat + 0.005, lng + 0.005]], {
      interactive: false, color: "#97442e", dashArray: "4 4", weight: 1, fillOpacity: 0.09,
    }).addTo(map);
    return () => { region.remove(); };
  }, [atlas, atlasStop, showRoutesOnly]);

  const selectStop = (index: number) => {
    setActiveIndex(index);
  };
  const locateUser = () => {
    if (!navigator.geolocation || !mapRef.current) { setLocationStatus("error"); return; }
    setLocationStatus("locating");
    mapRef.current.locate({ enableHighAccuracy: true, timeout: 10000, maximumAge: 120000 });
  };
  const locationLabel = locationStatus === "found" ? "已显示当前位置" : locationStatus === "error" ? "无法获取位置，请检查浏览器权限" : null;

  const mapCanvas = (
    <div className="photo-map-experiment__map-wrap">
      <div className="photo-map-experiment__map" ref={mapElement} />
      {atlas && <div className="atlas-gesture-hint" role="status" aria-live="polite" aria-atomic="true">
        {gestureHint === "wheel" ? "按住 Ctrl 或 ⌘ 滚动以缩放地图" : gestureHint === "touch" ? "双指移动或缩放地图" : null}
      </div>}
      {!atlas && <><div className="photo-map-experiment__map-label photo-map-experiment__map-label--top">{showRoutesOnly ? "Routes / field records" : "Archive / field map"}</div>
      <div className="photo-map-experiment__map-label photo-map-experiment__map-label--bottom">{showRoutesOnly ? "Walking routes + route stops" : "Photo archive + walking routes"}</div></>}
      <div className="photo-map-experiment__controls" aria-label="Map controls">
        <button type="button" onClick={() => mapRef.current?.zoomIn(1, { animate: !atlas })} title="放大地图" aria-label="Zoom in"><Plus size={19} /></button>
        <button type="button" onClick={() => mapRef.current?.zoomOut(1, { animate: !atlas })} title="缩小地图" aria-label="Zoom out"><Minus size={19} /></button>
        <button type="button" onClick={() => {
          if (atlas && showRoutesOnly && selectedRoute) selectRoute(null);
          else if (atlas && !showRoutesOnly) chooseRegion("");
          else mapRef.current?.fitBounds(visibleBounds, { padding: [40, 40], maxZoom: 11 });
        }} title={showRoutesOnly ? "查看全部路线" : "返回全图"} aria-label={showRoutesOnly ? "Show all routes" : atlas ? "Show all photos" : "Show all photos and routes"}><Maximize size={17} /></button>
        <button type="button" onClick={locateUser} title="定位到我的位置" aria-label="定位到我的位置" aria-busy={locationStatus === "locating"}><LocateFixed size={19} /></button>
      </div>
      {locationLabel && <p className="photo-map-experiment__status" role="status" aria-live="polite">{locationLabel}</p>}
    </div>
  );

  return (
    <article className={`photo-map-experiment${compact ? " photo-map-experiment--compact" : ""}`}>
      {!compact ? <header className="photo-map-experiment__intro">
        <div>
          <p className="experiment-kicker">Interaction lab / 06</p>
          <h1>Photographs in place.</h1>
          <p className="photo-map-experiment__dek">
            A map can be a second index for the archive: each pin is a photograph, each line a recorded walk.
          </p>
        </div>
        <div className="photo-map-experiment__meta">
          <span>Prototype</span>
          <strong>{stops.length.toString().padStart(2, "0")} field notes</strong>
          <small>{gpsCount} located points · {unlocatedCount} photos without a location · {routes.length} walking routes</small>
        </div>
      </header> : null}

      <section className={atlas ? "map-hub-demo__workspace" : "photo-map-experiment__stage"} aria-label={showRoutesOnly ? "Route map" : "Photo map"}>
        {atlas ? <div className={`map-hub-demo__map-column${showRoutesOnly ? "" : " map-hub-demo__map-column--photos"}`}>
          {!showRoutesOnly && <div className="atlas-toolbar">
            <AtlasPlacePicker collections={collections} value={regionalPhotos ? region : ""} onChange={chooseRegion} />
            {publishedDataStatus !== "loading" && <output className="atlas-visible-count">
              {publishedDataStatus === "error" ? "照片加载失败" : `视野内 ${visiblePhotoCount} 张`}
            </output>}
          </div>}
          {showRoutesOnly && <div className="map-hub-demo__map-label">
            <select className="atlas-route-picker" aria-label="Walking route" value={selectedRouteId ?? ""}
              disabled={!routes.length} onChange={(event) => selectRoute(event.currentTarget.value || null)}>
              <option value="">全部路线</option>
              {routes.map((route) => <option key={route.id} value={route.id}>
                {route.id === maclehoseSection2.id ? trailTitle : route.name ?? routeLabel(route)}
              </option>)}
            </select>
            {selectedRoute?.id === maclehoseSection2.id ? (
              <span className="atlas-route-distance">全程 {km(total)} km</span>
            ) : selectedRoute && (
              <a className="atlas-route-story-link" href={routeStoryHref(selectedRoute.id, selectedRoute.stops[routeStopIndex]?.id)}>
                <BookOpen size={16} aria-hidden="true" />
                路线故事 ↗
              </a>
            )}
            {!selectedRoute && <small>OpenStreetMap</small>}
          </div>}
          <div className="map-hub-demo__map-frame"><div className="photo-map-experiment__stage">{mapCanvas}</div></div>
        </div> : mapCanvas}

        {atlas && (showRoutesOnly && !routes.length && (routeStatus === "ready" || routeStatus === "error") ? <aside className="map-hub-demo__sidebar" aria-live="polite">
          <p>{routeStatus === "error" ? "Walking routes could not be loaded." : "No published walking routes."}</p>
          {routeStatus === "error" && <button type="button" onClick={onRetryRoutes}>Retry routes</button>}
        </aside> : showRoutesOnly ? <AtlasRouteCard routes={routes} route={selectedRoute} stopIndex={routeStopIndex}
          stopPhotos={stopPhotos} onRoute={selectRoute}
          onStop={(i) => {
            const stop = selectedRoute?.stops[i];
            if (!selectedRoute || !stop) return;
            selectRoute(selectedRoute.id, stop.id);
            mapRef.current?.panInside(stop.coordinate, { padding: [48, 48], animate: false });
          }}
          onOpen={photo => onOpen(photos.findIndex(p => p.id === photo.id), stopPhotos)}
        /> : atlasStop ? <AtlasPhotoCard onClose={closePrint} stop={atlasStop} index={printIndex} photos={groupPhotos}
          onSelect={selectPrint}
          onOpen={() => onOpen(photos.findIndex(p => p.id === atlasStop.photo.id), groupPhotos)}
        /> : publishedDataStatus === "error" ? <aside className="map-hub-demo__sidebar" aria-live="polite">
          <p>The photo archive could not be loaded.</p>
          <a href={window.location.href}>Reload photographs</a>
        </aside> : <AtlasOverview photos={publishedDataStatus ? undefined : photos} locatedCount={stops.length - unlocatedCount} />)}
        {!compact ? <aside className="photo-map-experiment__panel" aria-label="Photo map index">
          <div className="photo-map-experiment__panel-head">
            <div>
              <p className="experiment-kicker">Map index</p>
              <h2>{selectedArea === "All places" ? "All field notes" : selectedArea}</h2>
            </div>
            <span>{filteredStops.length.toString().padStart(2, "0")}</span>
          </div>

          <div className="photo-map-experiment__filters" aria-label="Filter by place">
            {areas.map((area) => (
              <button key={area} type="button" className={selectedArea === area ? "is-active" : ""} onClick={() => selectArea(area)}>
                {area}
              </button>
            ))}
          </div>

          <div className="photo-map-experiment__routes" aria-label="Walking routes">
            <div className="photo-map-experiment__routes-head">
              <span>Walking routes</span>
              <small>{routes.length.toString().padStart(2, "0")} connected</small>
            </div>
            <button type="button" className={selectedRouteId === null ? "is-active" : ""} onClick={() => { selectRoute(null); mapRef.current?.fitBounds(allBounds, { padding: [40, 40], maxZoom: 11 }); }}>
              <span className="photo-map-experiment__route-swatch photo-map-experiment__route-swatch--all" />
              <strong>All routes</strong>
              <small>Show the connected archive</small>
            </button>
            {routes.map((route, routeIndex) => (
              <button type="button" key={route.id} className={selectedRouteId === route.id ? "is-active" : ""} onClick={() => { selectRoute(route.id); mapRef.current?.fitBounds(route.bounds, { padding: [40, 40], maxZoom: 14 }); }}>
                <span className={`photo-map-experiment__route-swatch photo-map-experiment__route-swatch--${routeIndex % 6}`} style={route.color ? { background: route.color } : undefined} />
                <strong>{routeLabel(route)}</strong>
                <small>{route.stats.distance} km · {route.stops.length} stops</small>
              </button>
            ))}
          </div>

          {activeStop ? (
            <button type="button" className="photo-map-experiment__active" onClick={() => onOpen(photos.findIndex((photo) => photo.id === activeStop.photo.id), photos)}>
              <img
                src={activeStop.photo.mapSrc ?? sizedImageUrl(activeStop.photo.src, 720, 82)}
                {...(activeStop.photo.mapSrc ? {} : { srcSet: imageSrcSet(activeStop.photo.src, [360, 720], 82) })}
                sizes="(max-width: 900px) 100vw, 360px"
                alt={activeStop.photo.altText ?? activeStop.photo.title}
                decoding="async"
              />
              <span>
                <small>{activeStop.area} / {activeStop.note}</small>
                <strong>{activeStop.photo.title}</strong>
                <em>Open photograph ↗</em>
              </span>
            </button>
          ) : null}

          <div className="photo-map-experiment__list" role="list">
            {filteredStops.map((stop) => {
              const index = stops.findIndex((item) => item.photo.id === stop.photo.id);
              return (
                <button type="button" role="listitem" key={stop.photo.id} className={`photo-map-experiment__list-item${index === activeIndex ? " is-active" : ""}`} onClick={() => selectStop(index)}>
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <strong>{stop.area}</strong>
                  <small>{stop.photo.title}</small>
                </button>
              );
            })}
          </div>

          <p className="photo-map-experiment__note">同一位置的照片会聚合显示数量，点击聚合点可展开。已有 EXIF 或 CMS 坐标的照片保留自己的位置；路线点只为没有位置的路线照片提供坐标。没有位置的照片不会被放到地图上的虚假地点。</p>
        </aside> : null}
      </section>
    </article>
  );
}
