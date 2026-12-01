import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { photoCdnBase } from '../src/lib/photoDelivery.ts';

const dist = resolve(process.argv[2] ?? 'dist');
const printPath = 'assets/prints-v1';
const assets = await readdir(join(dist, printPath), { withFileTypes: true });
const files = [];
for (const asset of assets.filter(entry => entry.isDirectory())) {
  const filenames = await readdir(join(dist, printPath, asset.name));
  for (const name of filenames) {
    if (/^\d+(?:\.[a-f0-9]{12})?\.(?:avif|jpg|webp)$/.test(name)) files.push(`${printPath}/${asset.name}/${name}`);
  }
}
for (const name of await readdir(join(dist, 'assets'))) {
  if (/^(?:cover-\d+-[a-f0-9]{12}\.(?:jpg|webp|avif)|about-\d+-[a-f0-9]{8}\.webp)$/.test(name)) files.push(`assets/${name}`);
}

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pending = files.values();
const failures = [];
let matched = 0;

async function confirm(path, expected) {
  const response = await fetch(`${photoCdnBase}/${path}`, { signal: AbortSignal.timeout(25000) });
  if (response.status !== 200 || !response.headers.has('X-Gallery-Cache')) {
    await response.body?.cancel();
    throw new Error(`Worker response HTTP ${response.status}`);
  }
  if (sha(Buffer.from(await response.arrayBuffer())) !== expected) throw new Error('Image bytes differ');
}

async function warm() {
  for (const file of pending) {
    try {
      const expected = sha(await readFile(join(dist, file)));
      await confirm(file, expected).catch(() => confirm(file, expected));
      matched++;
    } catch (error) {
      failures.push({ file, error: error.message });
    }
  }
}

// Check the route before issuing the catalogue-wide requests.
if (!files.length) throw new Error('No built photo files found');
await confirm(files[0], sha(await readFile(join(dist, files[0]))));
await Promise.all(Array.from({ length: 6 }, warm));
console.log(JSON.stringify({ assets: assets.filter(entry => entry.isDirectory()).length, files: files.length, matched, failures }, null, 2));
if (failures.length) process.exitCode = 1;
