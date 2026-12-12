import { ChevronDown, Images } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Photo } from "../data/photos";
import { imageSrcSet, publishedAssetName, sizedImageUrl } from "../lib/imageUrl";
import { GalleryThumbnail, GalleryThumbnailsPaused, ScheduleVisiblePhotos } from "./GalleryThumbnail";
import "./lightboxFilmstrip.css";

type Props = {
  photos: Photo[];
  index: number;
  onNavigate: (index: number) => void;
  railOnly?: boolean;
  thumbnails?: ReadonlyMap<string, { src: string }>;
};

export function LightboxFilmstrip({ photos, index, onNavigate, railOnly = false, thumbnails }: Props) {
  const [expanded, setExpanded] = useState(true);
  const railId = useId();
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rail = railRef.current;
    const active = rail?.children[index];
    if (!expanded || !rail || !(active instanceof HTMLButtonElement)) return;

    const left = active.offsetLeft;
    if (left < rail.scrollLeft || left + active.offsetWidth > rail.scrollLeft + rail.clientWidth) {
      rail.scrollLeft = left - (rail.clientWidth - active.offsetWidth) / 2;
    }
  }, [expanded, index, photos]);

  if (photos.length < 2) return null;

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = photos.length - 1;
    let next: number;

    switch (event.key) {
      case "ArrowLeft": next = Math.max(0, index - 1); break;
      case "ArrowRight": next = Math.min(last, index + 1); break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }

    event.stopPropagation();
    event.preventDefault();
    const target = railRef.current?.children[next];
    if (target instanceof HTMLButtonElement) target.focus({ preventScroll: true });
    if (next !== index) onNavigate(next);
  }

  return (
    <div className="advanced-lightbox-filmstrip">
      {!railOnly && <div className="advanced-lightbox-filmstrip__toolbar">
        <button type="button" className="advanced-lightbox-filmstrip__toggle"
          aria-expanded={expanded} aria-controls={railId} onClick={() => setExpanded((open) => !open)}>
          <Images size={16} aria-hidden="true" />
          <span>Thumbnails</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <span className="advanced-lightbox-filmstrip__count" role="status">{index + 1} / {photos.length}</span>
      </div>}
      <div className="advanced-lightbox-filmstrip__rail" id={railId} ref={railRef}
        role="group" aria-label="Photo thumbnails" hidden={!expanded} onKeyDown={handleKeyDown}>
        <ScheduleVisiblePhotos value><GalleryThumbnailsPaused value={false}>
        {expanded && photos.map((photo, photoIndex) => {
          const active = photoIndex === index;
          const asset = thumbnails?.size ? publishedAssetName(photo.src) : undefined;
          const preview = photo.mapSrc ?? photo.previewSrc ?? (asset ? thumbnails?.get(asset)?.src : undefined);
          return (
            <button className="advanced-lightbox-filmstrip__thumbnail" type="button" key={`${photoIndex}:${photo.id}`}
              aria-label={`${photoIndex + 1}. ${photo.title}`} aria-current={active ? "true" : undefined}
              tabIndex={active ? 0 : -1} onClick={() => { if (!active) onNavigate(photoIndex); }}>
              <GalleryThumbnail src={preview ?? sizedImageUrl(photo.src, 160, 75)}
                srcSet={preview ? undefined : imageSrcSet(photo.src, [96, 192], 75)} sizes="72px"
                alt="" loading={active ? "eager" : "lazy"} decoding="async" fetchPriority="low" />
            </button>
          );
        })}
        </GalleryThumbnailsPaused></ScheduleVisiblePhotos>
      </div>
    </div>
  );
}
