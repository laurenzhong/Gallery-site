import { useContext } from "react";
import { MapPin, Route } from "lucide-react";
import { AtlasContext } from "../lib/useGalleryFeatures";

const modes = [
  { id: "photos", href: "/map", Icon: MapPin },
  { id: "routes", href: "/map?mode=routes#map-views", Icon: Route },
] as const;
export type MapMode = typeof modes[number]["id"];

export function AtlasHeading({ mode, onChange }: { mode: MapMode; onChange?: (mode: MapMode) => void }) {
  const { title, photosLabel, routesLabel } = useContext(AtlasContext);
  return <header className="map-hub-demo__hero">
    <h1>{title === "Field atlas" ? <>Field <em>atlas</em></> : title}</h1>
    <nav id="map-views" className="map-hub-demo__tabs" aria-label="Map views">
      {modes.map(({ id, href, Icon }) => {
        const children = <><Icon size={16} aria-hidden="true" />{id === "photos" ? photosLabel : routesLabel}</>;
        return onChange
          ? <button key={id} type="button" aria-pressed={mode === id} onClick={() => onChange(id)}>{children}</button>
          : <a key={id} href={href} aria-current={mode === id ? "page" : undefined}>{children}</a>;
      })}
    </nav>
  </header>;
}
