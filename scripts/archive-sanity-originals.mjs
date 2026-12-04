import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const sanityQuery = "https://zj2ik922.api.sanity.io/v2025-02-19/data/query/production";
const sanityImages = "https://cdn.sanity.io/images/zj2ik922/production/";
const bunnyDirectory = "https://sg.storage.bunnycdn.com/queenstown-gallery-originals/raw-private/";
const pageSize = 500;

async function request(fetcher, url, operation, options = {}) {
  const response = await fetcher(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${operation} returned HTTP ${response.status}`);
  }
  return response;
}

async function* sanityAssets(fetcher) {
  let cursor = "";
  while (true) {
    const url = new URL(sanityQuery);
    url.searchParams.set("query", `*[_type == "sanity.imageAsset" && _id > $cursor] | order(_id asc)[0...${pageSize}]{_id,url,size,sha1hash}`);
    url.searchParams.set("perspective", "published");
    url.searchParams.set("$cursor", JSON.stringify(cursor));
    const { result } = await (await request(fetcher, url, "Sanity inventory")).json();
    if (!Array.isArray(result)) throw new Error("Sanity returned an invalid image inventory");
    yield* result;
    if (result.length < pageSize) return;
    const next = result.at(-1)?._id;
    if (typeof next !== "string" || next <= cursor) throw new Error("Sanity image inventory did not advance");
    cursor = next;
  }
}

function sourceAsset(asset) {
  const match = /^image-([a-f0-9]{40})-([1-9]\d*x[1-9]\d*)-([a-z0-9]+)$/.exec(asset._id);
  if (!match || match[1] !== asset.sha1hash || !Number.isSafeInteger(asset.size) || asset.size < 1) {
    throw new Error("Invalid Sanity asset metadata");
  }
  const [, hash, dimensions, format] = match;
  const name = `${hash}-${dimensions}.${format}`;
  const source = new URL(name, sanityImages);
  if (source.href !== asset.url) throw new Error("Unexpected Sanity asset URL");
  source.searchParams.set("dlRaw", "true");
  return { name, source };
}

async function matchesSanity(response, asset) {
  const sha1 = createHash("sha1");
  let size = 0;
  for await (const chunk of response.body) {
    sha1.update(chunk);
    size += chunk.length;
  }
  return size === asset.size && sha1.digest("hex") === asset.sha1hash;
}

async function copyOriginal(fetcher, source, destination, asset, credentials, tempFile) {
  const response = await request(fetcher, source, "Sanity raw download", {
    headers: { Authorization: `Bearer ${credentials.sanityToken}` },
  });
  const sha1 = createHash("sha1");
  const sha256 = createHash("sha256");
  let size = 0;
  await pipeline(Readable.fromWeb(response.body), async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > asset.size) throw new Error("Sanity raw file exceeded its recorded size");
      sha1.update(chunk);
      sha256.update(chunk);
      yield chunk;
    }
  }, createWriteStream(tempFile));
  if (size !== asset.size || sha1.digest("hex") !== asset.sha1hash) {
    throw new Error("Sanity raw file failed size or SHA-1 verification");
  }

  const headers = { AccessKey: credentials.bunnyKey };
  const checksum = sha256.digest("hex").toUpperCase();
  const upload = await request(fetcher, destination, "Bunny upload", {
    method: "PUT",
    headers: { ...headers, Checksum: checksum, "Content-Type": "application/octet-stream", "Content-Length": String(size) },
    body: createReadStream(tempFile),
    duplex: "half",
  });
  await upload.body?.cancel();
  const stored = await request(fetcher, destination, "Bunny read-back", { headers });
  if (!await matchesSanity(stored, asset)) throw new Error("Bunny file failed size or SHA-1 verification");
}

export async function archiveSanityOriginals({ sanityToken, bunnyKey, fetcher = fetch }) {
  if (!sanityToken || !bunnyKey) throw new Error("SANITY_ORIGINALS_READ_TOKEN and BUNNY_ORIGINALS_STORAGE_KEY are required");
  const headers = { AccessKey: bunnyKey };
  const objects = await (await request(fetcher, bunnyDirectory, "Bunny inventory", { headers })).json();
  if (!Array.isArray(objects)) throw new Error("Bunny returned an invalid object inventory");
  const existing = new Map(objects.filter((object) => !object.IsDirectory).map((object) => [object.ObjectName, object]));
  const dir = await mkdtemp(join(tmpdir(), "gallery-originals-"));
  const summary = { checked: 0, archived: 0, alreadyPresent: 0, failed: 0 };

  try {
    for await (const asset of sanityAssets(fetcher)) {
      summary.checked++;
      try {
        const { name, source } = sourceAsset(asset);
        const stored = existing.get(name);
        const destination = new URL(name, bunnyDirectory);
        if (stored?.Length === asset.size) {
          const isVerified = /^[a-f0-9]{64}$/i.test(stored.Checksum) ||
            await matchesSanity(await request(fetcher, destination, "Bunny read-back", { headers }), asset);
          if (isVerified) {
            summary.alreadyPresent++;
            continue;
          }
        }
        await copyOriginal(fetcher, source, destination, asset, { sanityToken, bunnyKey }, join(dir, "original"));
        summary.archived++;
        console.log(`Archived and verified ${asset._id} (${asset.size} bytes)`);
      } catch (error) {
        summary.failed++;
        console.error(`${asset._id}: ${error.message}`);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const summary = await archiveSanityOriginals({
      sanityToken: process.env.SANITY_ORIGINALS_READ_TOKEN,
      bunnyKey: process.env.BUNNY_ORIGINALS_STORAGE_KEY,
    });
    console.log(JSON.stringify(summary));
    if (summary.failed || summary.checked === 0) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
