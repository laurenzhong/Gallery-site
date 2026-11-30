import { galleryAssetBase } from "./imageUrl";

// Verified WebP copies in ascending width order (640, 1400, 2200).
const pilotFiles = new Map<string, readonly [string, string, string]>([
  ["11c22da063ad6ff6ec545188db00ced84be45694-6048x4032.jpg", [
    "test/e02a64ff6832bd412df2.webp",
    "test/50a2ab6c6df8e46a1a38.webp",
    "long-term-media-pilot/10d37005879558294aff.webp",
  ]],
  ["69624c2a66bc67840d020603d8762d8a46466b5d-4032x6048.jpg", [
    "test/b6e6d1e1c54a36ee57a8.webp",
    "test/e36d72065b945a95decb.webp",
    "8514c33050e49e86606f.webp",
  ]],
  ["be21161b3aa7279458d32e49300f61d36a3d8e77-4032x6048.jpg", [
    "test/6ad678a26c0cc333725e.webp",
    "long-term-media-pilot/3ee22dc258e784789964.webp",
    "test/40f4f32dee2bc4172041.webp",
  ]],
  ["bfd16979a47a8f71dfbe9babe691c225c150314c-6048x4032.jpg", [
    "long-term-media-pilot/3d435641db4c5d323d2b.webp",
    "test/af06c432979507e427a7.webp",
    "test/e2c00b9f47386b47b34c.webp",
  ]],
  ["ee38fa1b59bce4b470b1c61ddec0bf90bcc4c2f8-6048x4032.jpg", [
    "ac212c8bf8ac892d26b6.webp",
    "test/c2df22f92cf9e3047273.webp",
    "test/021a38f3c14cfd508171.webp",
  ]],
  ["ef5dff3ed08005e0b163624955314dd19b14ed30-576x768.jpg", [
    "test/e83e4fa6ccf55c6c4736.webp",
    "858e9b9ba61b019fdc3f.webp",
    "207ee297058fcdc70117.webp",
  ]],
]);

export function pilotLightboxUrl(src: string, requiredWidth: number, originalWidth: number) {
  if (!src.startsWith(galleryAssetBase)) return;
  const asset = new URL(src);
  const files = pilotFiles.get(src.slice(galleryAssetBase.length).split("?")[0]);
  if (!files || asset.hash) return;
  // Crops and other editorial transforms need the original image pipeline.
  for (const [key, value] of asset.searchParams) {
    if (key === "fit" && value === "max" || key === "auto" && value === "format") continue;
    if (key !== "w" && key !== "q") return;
  }
  if (requiredWidth > 2200 && originalWidth > 2200) return;
  const file = files[requiredWidth <= 640 ? 0 : requiredWidth <= 1400 ? 1 : 2];
  return "https://img.queenstown.top/" + file;
}
