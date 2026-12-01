import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { printDirectory } from "../src/lib/publishedPrints.ts";

export const galleryImageManifestPath = "assets/gallery-image-manifest.json";

export async function writeGalleryImageManifest(dist: string, published: Record<string, number[]>) {
  const files: string[] = [];
  for (const asset of Object.keys(published).sort()) {
    const directory = `${printDirectory}/${asset}`;
    const filenames = await readdir(join(dist, directory));
    for (const name of filenames) {
      if (/^\d+(?:\.[a-f0-9]{12})?\.(?:avif|jpg|webp)$/.test(name)) files.push(`${directory}/${name}`);
    }
  }
  for (const name of await readdir(join(dist, "assets"))) {
    if (/^(?:cover-\d+-[a-f0-9]{12}\.(?:jpg|webp|avif)|about-\d+-[a-f0-9]{8}\.webp)$/.test(name)) files.push(`assets/${name}`);
  }
  const result: Record<string, string> = {};
  for (const file of files.sort()) {
    result[file] = createHash("sha256").update(await readFile(join(dist, file))).digest("hex");
  }
  await writeFile(join(dist, galleryImageManifestPath), JSON.stringify(result));
}
