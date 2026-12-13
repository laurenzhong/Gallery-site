import { AtlasHeading, type MapMode } from "./AtlasHeading";
import { useCallback, useState } from "react";
import type { Photo } from "../data/photos";
import { useCmsMapRoutes, useMapPhotoLocations } from "../lib/mapRoutes";
import { storyRoutes } from "../data/routes";
import { isSanityConfigured } from "../lib/sanity";
import { PhotoMapCanvas } from "./PhotoMapExperiment";
import "./fieldAtlas.css";
import "./atlasNotes.css";

export function MapHubDemo({ photos, onOpen, publishedDataStatus, viewedPhotoId, restoredPhotoId, atlasPending }: {
  photos: Photo[];
  onOpen: (index: number, photos?: Photo[]) => void;
  publishedDataStatus?: "loading" | "error";
  atlasPending?: boolean;
  viewedPhotoId?: string;
  restoredPhotoId?: string;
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
    window.history.replaceState(window.history.state, "", url);
  }, []);
  const focusRoutes = useCallback(() => changeMode("routes"), [changeMode]);

  return (
    <article className="map-hub-demo atlas-v2">
      <AtlasHeading mode={mode} onChange={changeMode} />

      <PhotoMapCanvas routes={routes} routeStatus={atlasPending && routeData.status === "ready" ? "loading" : routeData.status}
        onRetryRoutes={routeData.retry}
        photoLocations={photoLocations} viewedPhotoId={viewedPhotoId} restoredPhotoId={restoredPhotoId}
        onRouteFocus={focusRoutes} photos={photos} onOpen={onOpen}
        publishedDataStatus={publishedDataStatus} compact atlas showRoutesOnly={mode === "routes"} />

    </article>
  );
}
