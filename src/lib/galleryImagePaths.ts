export const galleryImageCdn = "https://queenstown-gallery.b-cdn.net";
export const galleryImageDirectory = "gallery-images/v1";
export const galleryImageBase = `${galleryImageCdn}/${galleryImageDirectory}/`;
export const galleryImageReleaseFile = "node_modules/.tmp/gallery-image-release.json";

export function galleryImageFile(path: string) {
  return galleryImageBase + path;
}

export function avifPrintPath(asset: string, width: number) {
  return `assets/prints-v1/${asset}/${width}.q75.avif`;
}
