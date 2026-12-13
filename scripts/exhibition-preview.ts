import { createHash } from "node:crypto";
import { galleryImageBase } from "../src/lib/galleryImagePaths.ts";
import { resolveGalleryFeatures, type GalleryFeatureDocuments } from "../src/lib/galleryFeatures.ts";
import { galleryAssetBase } from "../src/lib/imageUrl.ts";
import { printPath } from "../src/lib/publishedPrints.ts";

// Only the home document needs this preview. Key the style by asset so a
// live programme change cannot leave the previous image behind a new cover.
export async function exhibitionPreviewStyle(documents: GalleryFeatureDocuments, files: Record<string, string>, onUnavailable?: (asset: string) => void) {
  if (!documents.exhibitionProgram && !documents.availableCovers) return "";
  const program = resolveGalleryFeatures(documents).exhibitionProgram;
  const cover = program.editions[0]?.cover;
  if (!program.showOnHome || !cover?.startsWith(galleryAssetBase)) return "";
  const asset = cover.slice(galleryAssetBase.length);
  const path = printPath(asset, 160);
  const checksum = files[path];
  if (!checksum) return "";

  try {
    const response = await fetch(galleryImageBase + path, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 8192 || createHash("sha256").update(bytes).digest("hex") !== checksum) {
      throw new Error("Unexpected preview size or checksum");
    }
    return `<style>.featured-exhibition[data-print="${asset}"]{background-image:url(data:image/webp;base64,${bytes.toString("base64")})}</style>`;
  } catch (error) {
    onUnavailable?.(asset);
    console.warn("Exhibition preview unavailable. The full cover will still load.", String(error));
    return "";
  }
}
