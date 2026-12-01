import { AtlasHeading, type MapMode } from "./AtlasHeading";
import { useCallback, useState } from "react";
import type { Photo } from "../data/photos";
import { useMapRoutes } from "../lib/mapRoutes";
import { PhotoMapCanvas } from "./PhotoMapExperiment";
import "./fieldAtlas.css";

export function MapHubDemo({ photos, onOpen, publishedDataStatus }: {
  photos: Photo[];
  onOpen: (index: number, photos?: Photo[]) => void;
  publishedDataStatus?: "loading" | "error";
}) {
  const [mode, setMode] = useState<MapMode>(() => {
    const query = new URLSearchParams(window.location.search);
    return query.get("mode") === "routes" || (!query.has("mode") && query.has("map-route")) ? "routes" : "photos";
  });

  const [priorityRoute] = useState(() => mode === "routes" ? new URLSearchParams(window.location.search).get("map-route") ?? undefined : undefined);
  const routes = useMapRoutes(true, priorityRoute, mode === "routes" || publishedDataStatus !== "loading");
  const changeMode = useCallback((next: MapMode) => {
    setMode(next);
    const url = new URL(window.location.href);
    url.searchParams.set("mode", next);
    window.history.replaceState({}, "", url);
  }, []);
  const focusRoutes = useCallback(() => changeMode("routes"), [changeMode]);

  return (
    <article className="map-hub-demo">
      <AtlasHeading mode={mode} onChange={changeMode} />

      <PhotoMapCanvas routes={routes} onRouteFocus={focusRoutes} photos={photos} onOpen={onOpen}
        publishedDataStatus={publishedDataStatus} compact atlas showRoutesOnly={mode === "routes"} />

    </article>
  );
}
