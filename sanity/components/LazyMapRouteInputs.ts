import { createElement, lazy, Suspense, type ComponentType } from "react";

const fallback = createElement("p", { role: "status" }, "正在加载路线字段…");

function lazyInput<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  const Input: ComponentType<Props> = lazy(async () => ({ default: await load() }));
  return function RouteInput(props: Props) {
    return createElement(Suspense, { fallback }, createElement(Input, props));
  };
}

const routeInputs = () => import("./MapRouteInputs");

export const MapRouteStatsInput = lazyInput(() => routeInputs().then(fields => fields.MapRouteStatsInput));
export const CollapsedTrackPointsInput = lazyInput(() => routeInputs().then(fields => fields.CollapsedTrackPointsInput));
export const MapRouteStopsInput = lazyInput(() => routeInputs().then(fields => fields.MapRouteStopsInput));
export const MapRouteStopIndexInput = lazyInput(() => routeInputs().then(fields => fields.MapRouteStopIndexInput));
export const MapRoutePhotosInput = lazyInput(() => routeInputs().then(fields => fields.MapRoutePhotosInput));
export const MapRouteSlugInput = lazyInput(() => import("./MapRouteSlugInput").then(field => field.MapRouteSlugInput));
