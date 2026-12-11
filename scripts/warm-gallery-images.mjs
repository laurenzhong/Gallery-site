import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { photoDeliveryUrl } from '../src/lib/photoDelivery.ts';
import { galleryImageFile } from '../src/lib/galleryImagePaths.ts';
import { galleryImageManifestPath } from './gallery-image-manifest.ts';

const manifestFile = process.argv[2];
let manifest;
if (manifestFile) {
  manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
} else {
  const response = await fetch(`https://www.queenstown.top/${galleryImageManifestPath}`, { signal: AbortSignal.timeout(30000) });
  if (response.status !== 200) throw new Error(`Live image manifest HTTP ${response.status}`);
  manifest = await response.json();
}
const { files: publishedFiles, ...legacyManifest } = manifest;
const files = Object.entries(publishedFiles ?? legacyManifest);
const assets = new Set(files.map(([path]) => /^assets\/prints-v1\/([^/]+)\//.exec(path)?.[1]).filter(Boolean));

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pending = files.values();
const failures = [];
let matched = 0;
let completed = 0;

async function confirm(path, expected) {
  const url = publishedFiles ? galleryImageFile(path) : photoDeliveryUrl("/" + path, true);
  const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (response.status !== 200 || !response.headers.has('cdn-pullzone')) {
    await response.body?.cancel();
    throw new Error(`Bunny response HTTP ${response.status}`);
  }
  if (sha(Buffer.from(await response.arrayBuffer())) !== expected) throw new Error('Image bytes differ');
}

async function warm() {
  for (const [file, expected] of pending) {
    try {
      await confirm(file, expected).catch(() => confirm(file, expected));
      matched++;
    } catch (error) {
      failures.push({ file, error: error.message });
    }
    completed++;
    if (completed % 100 === 0) console.error(`Gallery images ${completed}/${files.length}, ${matched} verified`);
  }
}

// Check the route before issuing the catalogue-wide requests.
if (!files.length) throw new Error('No built photo files found');
await confirm(...files[0]).catch(() => confirm(...files[0]));
await Promise.all(Array.from({ length: 12 }, warm));
console.log(JSON.stringify({ assets: assets.size, files: files.length, matched, failures }, null, 2));
if (failures.length) process.exitCode = 1;
