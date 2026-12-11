import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { buildEntryImages } from "./build-entry-images.ts";
import { buildPrintAvifs, copyPrints, preparePrints } from "./build-published-prints.ts";
import { galleryImageChecksums } from "./gallery-image-manifest.ts";
import { downloadGalleryImageRelease, parseGalleryImageRelease, type GalleryImageRelease } from "./gallery-image-release.ts";

function sorted<T>(index: Record<string, T>) {
  return Object.fromEntries(Object.keys(index).sort().map(key => [key, index[key]]));
}

const project = "zj2ik922";
const dataset = "production";
const pageContentMode = process.env.VITE_PAGE_CONTENT_MODE === "stable" ? "stable" : "published";
const previous = await downloadGalleryImageRelease("latest", true);
if (previous && (previous.project !== project || previous.dataset !== dataset)) {
  throw new Error("The active gallery image release belongs to a different project or dataset");
}
const reused: Record<string, string> = {};
function keepPublished(file: string) {
  const hash = previous?.files[file];
  if (!hash) return false;
  reused[file] = hash;
  return true;
}

let directory: string;
if (process.argv[2]) {
  directory = resolve(process.argv[2]);
  await mkdir(directory);
} else {
  await mkdir(".qa", { recursive: true });
  directory = await mkdtemp(".qa/gallery-images-");
}
await mkdir(join(directory, "assets"), { recursive: true });
const base = `https://cdn.sanity.io/images/${project}/${dataset}/`;
const start = performance.now();
const archiveCache = "node_modules/.cache/gallery/year-archive.json";
await mkdir("node_modules/.cache/gallery", { recursive: true });
const archive = await promisify(execFile)(process.execPath, ["scripts/sync-year-archive.mjs", "--output", archiveCache], {
  env: { ...process.env, VITE_SANITY_PROJECT_ID: project, VITE_SANITY_DATASET: dataset },
});
console.log(archive.stdout.trim());
if (archive.stderr) console.warn(archive.stderr.trim());
const captureDates = JSON.parse(await readFile(archiveCache, "utf8")) as { hash: string; capturedAt?: string }[];
const prepared = await preparePrints(project, dataset);
if (Object.keys(prepared.prints).length === 0) throw new Error("No published photos were prepared");
await copyPrints(prepared, directory);
console.log(`Base prints: ${Math.round((performance.now() - start) / 1000)}s`);

const entryStart = performance.now();
const images = new Map<string, Buffer>();
const entry = await buildEntryImages(project, dataset, pageContentMode, (file, bytes) => images.set(file, bytes),
  keepPublished, previous?.entry.homeFormats);
for (const [file, bytes] of images) await writeFile(join(directory, file), bytes);
console.log(`Homepage and Photobalcony: ${Math.round((performance.now() - entryStart) / 1000)}s`);

const avifStart = performance.now();
const { archiveAvifs, printAvifs } = await buildPrintAvifs(prepared.prints, base, directory, keepPublished);
console.log(`Archive and lightbox AVIFs: ${Math.round((performance.now() - avifStart) / 1000)}s`);

const generated = await galleryImageChecksums(directory);
// Keep the verified bytes at an existing URL across encoder platforms.
for (const file of Object.keys(generated)) keepPublished(file);
const release: GalleryImageRelease = {
  schema: 1,
  project, dataset, pageContentMode,
  files: sorted({ ...generated, ...reused }),
  prints: sorted(prepared.prints),
  homeGalleryJpegs: sorted(prepared.homeGalleryJpegs),
  archiveGridWebps: sorted(prepared.archiveGridWebps),
  archiveAvifs: sorted(archiveAvifs),
  printAvifs: sorted(printAvifs),
  archiveCaptureDates: Object.fromEntries(captureDates.flatMap(photo => photo.capturedAt ? [[photo.hash, photo.capturedAt]] : [])),
  entry,
};
const json = JSON.stringify(release);
parseGalleryImageRelease(json);
await writeFile(join(directory, "release.json"), json);
console.log(`Prepared ${Object.keys(release.files).length} files, reused ${Object.keys(reused).length} published variants, in ${resolve(directory)}`);
