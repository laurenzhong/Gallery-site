import { MapPin, Route } from "lucide-react";

const modes = [
  { id: "photos", label: "Photo map", href: "/map", Icon: MapPin },
  { id: "routes", label: "Routes", href: "/map?mode=routes#map-views", Icon: Route },
] as const;
export type MapMode = typeof modes[number]["id"];

export function AtlasHeading({ mode, onChange }: { mode: MapMode; onChange?: (mode: MapMode) => void }) {
  return <header className="map-hub-demo__hero">
    <h1>Field <em>atlas</em></h1>
    <nav id="map-views" className="map-hub-demo__tabs" aria-label="Map views">
      {modes.map(({ id, label, href, Icon }) => {
        const children = <><Icon size={16} aria-hidden="true" />{label}</>;
        return onChange
          ? <button key={id} type="button" aria-pressed={mode === id} onClick={() => onChange(id)}>{children}</button>
          : <a key={id} href={href} aria-current={mode === id ? "page" : undefined}>{children}</a>;
      })}
    </nav>
  </header>;
}
