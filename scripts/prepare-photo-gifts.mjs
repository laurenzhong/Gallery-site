import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadGiftSignatures, renderGift } from "../server/photo-gift-art.mjs";
import { readCatalog } from "../server/photo-gift-catalog.mjs";
import { artworkKey, giftDirectory, giftsEnabled } from "../server/photo-gift-files.mjs";

const maxSourceBytes = 32_000_000;

async function download(url, fetchImpl) {
  // readCatalog constructs the derivative from the project's validated asset
  // reference. Never follow redirects, or accept another host or arbitrary SVG.
  if (!url.startsWith("https://cdn.sanity.io/images/")) throw new Error("Invalid photo origin");
  const response = await fetchImpl(url, {
    redirect: "error", signal: AbortSignal.timeout(12000), headers: { Accept: "image/jpeg" },
  });
  if (response.status !== 200 || !/^image\/jpeg(?:;|$)/i.test(response.headers.get("content-type")) ||
      Number(response.headers.get("content-length")) > maxSourceBytes) {
    await response.body?.cancel();
    throw new Error("Invalid photo response");
  }

  let length = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > maxSourceBytes) throw new Error("Photo too large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, length);
  if (length < 4 || bytes.readUInt16BE(0) !== 0xffd8) throw new Error("Invalid JPEG");
  return bytes;
}

export async function preparePhotoGifts({ env = process.env, fetchImpl = fetch, directory = giftDirectory } = {}) {
  await mkdir(directory, { recursive: true });
  const manifest = join(directory, "manifest.json");
  await writeFile(manifest, "{}");
  if (!giftsEnabled(env)) return 0;

  const signatures = await loadGiftSignatures(env);
  const catalog = await readCatalog({ env, fetchImpl }).catch(() => {
    console.warn("Photo gift catalog unavailable. No photo gifts prepared.");
    return [];
  });
  const entries = {};
  let count = 0;
  // Sequential decode bounds memory and caps the private bundle at twelve pairs.
  for (const photo of catalog.slice(0, 12)) {
    const key = artworkKey(photo);
    try {
      const { attachment, preview } = await renderGift(await download(photo.url, fetchImpl), signatures);
      await writeFile(join(directory, key + ".jpg"), attachment);
      await writeFile(join(directory, key + ".preview.jpg"), preview);
      entries[key] = [attachment.length, preview.length];
      count++;
    } catch {
      console.warn("Skipped an unavailable photo gift during export.");
    }
  }
  await writeFile(manifest, JSON.stringify(entries));
  return count;
}

if (import.meta.main) {
  const count = await preparePhotoGifts();
  console.log(`Prepared ${count} private photo gifts.`);
}
