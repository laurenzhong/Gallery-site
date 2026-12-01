import { AtlasHeading, type MapMode } from "./AtlasHeading";
import { useCallback, useState } from "react";
import type { Photo } from "../data/photos";
import { useCmsMapRoutes, useMapPhotoLocations } from "../lib/mapRoutes";
import { storyRoutes } from "../data/routes";
import { isSanityConfigured } from "../lib/sanity";
import { PhotoMapCanvas } from "./PhotoMapExperiment";
import "./fieldAtlas.css";

export function MapHubDemo({ photos, onOpen, publishedDataStatus, viewedPhotoId }: {
  photos: Photo[];
  onOpen: (index: number, photos?: Photo[]) => void;
  publishedDataStatus?: "loading" | "error";
  viewedPhotoId?: string;
}) {
  const [mode, setMode] = useState<MapMode>(() => {
    const query = new URLSearchParams(window.location.search);
    return query.get("mode") === "routes" || (!query.has("mode") && query.has("map-route")) ? "routes" : "photos";
  });

  const [priorityRoute] = useState(() => mode === "routes" ? new URLSearchParams(window.location.search).get("map-route") ?? undefined : undefined);
  const [routesOpened, setRoutesOpened] = useState(mode === "routes");
  const routeData = useCmsMapRoutes(undefined, priorityRoute, routesOpened);
  const routes = isSanityConfigured() ? routeData.routes : storyRoutes;
  const photoLocations = useMapPhotoLocations(mode === "photos" && !publishedDataStatus);
  const changeMode = useCallback((next: MapMode) => {
    setMode(next);
    if (next === "routes") setRoutesOpened(true);
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    window.history.replaceState({}, "", url);
  }, []);
  const focusRoutes = useCallback(() => changeMode("routes"), [changeMode]);

  return (
    <article className="map-hub-demo">
      <AtlasHeading mode={mode} onChange={changeMode} />

      <PhotoMapCanvas routes={routes} routeStatus={routeData.status} onRetryRoutes={routeData.retry}
        photoLocations={photoLocations} viewedPhotoId={viewedPhotoId} onRouteFocus={focusRoutes} photos={photos} onOpen={onOpen}
        publishedDataStatus={publishedDataStatus} compact atlas showRoutesOnly={mode === "routes"} />

    </article>
  );
}
