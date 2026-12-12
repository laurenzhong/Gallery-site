// The recipe is part of the immutable URL. Change the version if the encoder changes.
export const printDirectory = "assets/prints-v1";
export const printWidths = [160, 320, 480, 640, 960, 1400, 1920, 2340];
export const homeGalleryJpegWidths = { city: [720, 1120], harbor: [800, 1600] } as const;
export type ArchiveGridWebps = Record<string, { width: number; path: string }[]>;

export type HomePrint = number | { width: number; hash: string };

export function homePrintPath(asset: string, rendition: HomePrint) {
  const name = typeof rendition === "number" ? rendition : `${rendition.width}.${rendition.hash}`;
  return `${printDirectory}/${asset}/${name}.avif`;
}

export type PrintFormat = "jpg" | "webp" | "avif";

export function printPath(asset: string, width: number, format: PrintFormat = width >= 960 ? "jpg" : "webp") {
  return `${printDirectory}/${asset}/${width}.${format}`;
}

// Only share the Archive URL when the release certifies identical bytes.
// Keep the immutable home URL if either file is missing or re-encoded.
export function sharedHomeFormats(formats: Record<string, HomePrint[]>, files: Record<string, string>, archiveAvifs: Record<string, number[]>) {
  return Object.fromEntries(Object.entries(formats).map(([asset, prints]) => [
    asset,
    prints.map(print => {
      if (typeof print === "number" || !archiveAvifs[asset]?.includes(print.width)) return print;
      const hash = files[homePrintPath(asset, print)];
      return hash && hash === files[printPath(asset, print.width, "avif")] ? print.width : print;
    }),
  ]));
}
