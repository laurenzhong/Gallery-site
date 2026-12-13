import type { Photo } from "../../data/photos";
import type { ArchivePhoto } from "../../lib/yearArchive";
import { catalog, type Frame } from "./catalog";

// The archive controls membership and order. Use the original image hash to
// attach measured colour and camera metadata, even for duplicate CMS documents.
const samples = new Map(catalog.map(item => [item.hash, item]));
type EnrichedPhoto = Photo & { archiveColours?: (string | null)[]; focal?: string };

export function paletteFor(photo: EnrichedPhoto): readonly string[] {
  const sample = photo.hash && samples.get(photo.hash);
  if (sample && sample.palette.length) return sample.palette;
  return Array.from(new Set(photo.archiveColours?.filter((c): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c))));
}

export function archiveFrames(photos: readonly ArchivePhoto[], storyCoverIds?: string[]): Frame[] {
  const stories = storyCoverIds && new Set(storyCoverIds);
  return photos.map(photo => {
    const sample = samples.get(photo.hash);
    const hasStory = stories ? stories.has(photo.id) || sample?.ids.some(id => stories.has(id)) : false;
    return {
      photo,
      hash: photo.hash, title: photo.title, filename: photo.filename,
      at: photo.capturedAt ?? sample?.at ?? "",
      slug: photo.slug ?? "", ids: sample?.ids ?? [photo.id],
      focal: (photo as EnrichedPhoto).focal ?? sample?.focal ?? "",
      place: photo.coordinateVisibility === "private" ? "" : photo.place ?? sample?.place ?? "",
      story: hasStory ? photo.id : undefined,
      palette: [...paletteFor(photo)],
    };
  });
}
