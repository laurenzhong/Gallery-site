import { useContext } from "react";
import type { Photo } from "../data/photos";
import { ArrowUpRight, ChevronDown, MapPin } from "lucide-react";
import { sizedImageUrl } from "../lib/imageUrl";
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

export function AtlasNotes({ photos }: { photos: Photo[] }) {
  const { trailAvailable, showTrailCard, trailCover, trailTitle, stations } = useContext(AtlasContext);
  if (!trailAvailable || !showTrailCard) return null;
  // Resolve both the cover and fallback against the current public catalogue.
  const cover = photos.find(photo => photoKey(photo) === trailCover)
    ?? photos.find(photo => photoKey(photo) === stations[0]?.photo);
  return <div className="atlas-notes">
    <a className="atlas-notes__walk" href="/field-notes">
      {cover && <img src={sizedImageUrl(cover.src, 640)} alt="" />}
      <span><small>路线跟读 · {stations.length} 站</small><strong>{trailTitle}</strong></span>
      <ArrowUpRight size={20} aria-hidden="true" />
    </a>
  </div>;
}
