import type { Photo } from "../data/photos";
import { ArrowUpRight, ChevronDown, MapPin } from "lucide-react";
import { sizedImageUrl } from "../lib/imageUrl";
import { fieldAreas, illustrations, photoKey, type FieldArea } from "./fieldReader/locations";

export function AtlasPlacePicker({ collections, value, onChange }: {
  collections: Map<FieldArea, Photo[]>; value: FieldArea | ""; onChange: (key: FieldArea | "") => void;
}) {
  return <label className="atlas-notes__area">
    <MapPin size={16} aria-hidden="true" />
    <select aria-label="按地区浏览照片" value={value} disabled={!collections.size}
      onChange={event => onChange(event.currentTarget.value as FieldArea | "")}>
      <option value="">全部地区</option>
      {Array.from(collections, ([key, group]) =>
        <option key={key} value={key}>{fieldAreas[key]} · {group.length} 张</option>)}
    </select>
    <ChevronDown size={16} aria-hidden="true" />
  </label>;
}

export function AtlasNotes({ photos }: { photos: Photo[] }) {
  // Use the first illustration only if it is still published.
  const cover = photos.find(photo => photoKey(photo) === illustrations[0]);
  return <div className="atlas-notes">
    <a className="atlas-notes__walk" href="/field-notes">
      {cover && <img src={sizedImageUrl(cover.src, 640)} alt="" />}
      <span><small>路线跟读 · {illustrations.length} 站</small><strong>{fieldAreas.maclehose}</strong></span>
      <ArrowUpRight size={20} aria-hidden="true" />
    </a>
  </div>;
}
