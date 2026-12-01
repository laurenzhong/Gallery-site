// The recipe is part of the immutable URL. Change the version if the encoder changes.
export const printDirectory = "assets/prints-v1";
export const printWidths = [160, 320, 480, 640, 960, 1400, 1920, 2340];

export function printPath(asset: string, width: number) {
  return `${printDirectory}/${asset}/${width}.${width >= 960 ? "jpg" : "webp"}`;
}
