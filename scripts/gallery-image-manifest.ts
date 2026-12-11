import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { imageFilePath } from "./gallery-image-release.ts";

export const galleryImageManifestPath = "assets/gallery-image-manifest.json";

export async function galleryImageChecksums(directory: string) {
  const files = (await readdir(directory, { recursive: true })).map(file => file.replaceAll("\\", "/"))
    .filter(file => imageFilePath.test(file));
  const result: Record<string, string> = {};
  for (const file of files.sort()) {
    result[file] = createHash("sha256").update(await readFile(join(directory, file))).digest("hex");
  }
  return result;
}
