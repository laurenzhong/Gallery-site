import { useContext } from "react";
import type { Photo } from "../data/photos";
import { ArrowUpRight, ChevronDown, MapPin } from "lucide-react";
import { sizedImageUrl } from "../lib/imageUrl";
import { revealDetailOnScroll } from "../lib/revealOnScroll";
import { AtlasContext } from "../lib/useGalleryFeatures";
import { photoKey, type FieldArea } from "./fieldReader/locations";

export function AtlasPlacePicker({ collections, value, onChange }: {
  collections: Map<FieldArea, Photo[]>; value: FieldArea | ""; onChange: (key: FieldArea | "") => void;
}) {
  const { areas } = useContext(AtlasContext);
  return <label className="atlas-notes__area">
    <MapPin size={16} aria-hidden="true" />
    <select aria-label="按地区浏览照片" value={value} disabled={!collections.size}
      onChange={event => onChange(event.currentTarget.value as FieldArea | "")}>
      <option value="">全部地区</option>
      {areas.map(({ id, label }) => {
        const group = collections.get(id);
        return group && <option key={id} value={id}>{label} · {group.length} 张</option>;
      })}
    </select>
    <ChevronDown size={16} aria-hidden="true" />
  </label>;
}

// Both the document and interactive map can show the introduction and archive link
// before the current catalogue authorizes individual images and their counts.
export function AtlasOverview({ photos, locatedCount }: { photos?: Photo[]; locatedCount?: number }) {
  const { intro, showStats } = useContext(AtlasContext);
  const originals = photos && new Set(photos.map(photoKey)).size;
  return <aside className="map-hub-demo__sidebar" aria-label="Photo archive overview">
    {photos && <AtlasNotes photos={photos} />}
    <p className="map-hub-demo__copy" role={photos ? undefined : "status"}>{intro}</p>
    {photos && showStats && <div className="map-hub-demo__stats" ref={revealDetailOnScroll}>
      <div><strong>{photos.length}</strong><span>records</span></div>
      <div><strong>{locatedCount}</strong><span>on map</span></div>
      <div><strong>{new Set(photos.map(photo => photo.category)).size}</strong><span>categories</span></div>
    </div>}
    <a className="map-hub-demo__text-link" href="/archive">全部作品{photos && ` · ${originals} 张`} <span aria-hidden="true">↗</span></a>
  </aside>;
}

function AtlasNotes({ photos }: { photos: Photo[] }) {
  const { trailAvailable, showTrailCard, trailCover, trailTitle, stations } = useContext(AtlasContext);
  if (!trailAvailable || !showTrailCard) return null;
  // Resolve both the cover and fallback against the current public catalogue.
  const cover = photos.find(photo => photoKey(photo) === trailCover)
    ?? photos.find(photo => photoKey(photo) === stations[0]?.photo);
  return <div className="atlas-notes">
    <a className="atlas-notes__walk" href="/field-notes">
      {cover && <img src={sizedImageUrl(cover.src, 640)} alt="" />}
      <span><small>路线故事 · {stations.length} 站</small><strong>{trailTitle}</strong></span>
      <ArrowUpRight size={20} aria-hidden="true" />
    </a>
  </div>;
}
