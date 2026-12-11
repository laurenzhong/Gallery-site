import { createHash } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { galleryImageBase, galleryImageDirectory } from "../src/lib/galleryImagePaths.ts";
import { parseGalleryImageRelease, releaseHash } from "./gallery-image-release.ts";

const storage = `https://sg.storage.bunnycdn.com/queenstown-gallery/${galleryImageDirectory}/`;
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function publishGalleryImages(directory: string, key: string, fetcher = fetch) {
  if (!directory || !key) throw new Error("An image directory and BUNNY_GALLERY_STORAGE_KEY are required");
  const text = await readFile(join(directory, "release.json"), "utf8");
  const manifest = parseGalleryImageRelease(text);
  const release = sha256(text);
  const manifestPath = `releases/${release}.json`;
  const access = { AccessKey: key };
  const files = Object.entries(manifest.files);
  let uploaded = 0;

  async function request<T>(url: string, read: (response: Response) => Promise<T>, options: RequestInit = {}, allowMissing = false) {
    const bytes = Number(new Headers(options.headers).get("Content-Length")) || 0;
    const timeout = 90_000 + Math.ceil(bytes / 12);
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetcher(url, { ...options, redirect: "error", signal: AbortSignal.timeout(timeout) });
        if (response.ok) return await read(response);
        await response.body?.cancel();
        if (allowMissing && response.status === 404) return undefined;
        const error = new Error(`Bunny HTTP ${response.status}: ${new URL(url).pathname}`);
        if (response.status !== 429 && response.status < 500) throw Object.assign(error, { permanent: true });
        throw error;
      } catch (error) {
        if (attempt === 3 || (error as { permanent?: boolean }).permanent) {
          throw new Error(`${options.method ?? "GET"} ${new URL(url).pathname}: ${String(error)}`);
        }
        await new Promise(resolve => setTimeout(resolve, 750 * attempt));
      }
    }
  }

  async function getStored(path: string) {
    return request(storage + path, async response => Buffer.from(await response.arrayBuffer()), { headers: access }, true);
  }

  async function put(path: string, bytes: Buffer, hash: string) {
    const type = path.endsWith(".json") ? "application/json" : path.endsWith(".jpg") ? "image/jpeg" : "image/" + path.split(".").at(-1);
    await request(storage + path, async response => { await response.body?.cancel(); }, {
      method: "PUT",
      headers: { ...access, "Content-Type": type, "Content-Length": String(bytes.length), Checksum: hash.toUpperCase() },
      body: new Uint8Array(bytes),
    });
  }

  async function putVerified(path: string, bytes: Buffer, hash: string) {
    await put(path, bytes, hash);
    const stored = await getStored(path);
    if (!stored || sha256(stored) !== hash) throw new Error(`Bunny checksum mismatch for ${path}`);
  }

  const current = await getStored("current.json");
  const previousId: unknown = current && JSON.parse(current.toString("utf8")).release;
  if (current && (typeof previousId !== "string" || !releaseHash.test(previousId))) {
    throw new Error("Invalid current image release pointer");
  }
  const previous = typeof previousId === "string" ? await getStored(`releases/${previousId}.json`) : undefined;
  if (previousId && (!previous || sha256(previous) !== previousId)) {
    throw new Error("Current Bunny image release checksum mismatch");
  }
  const previousFiles = previous ? parseGalleryImageRelease(previous.toString("utf8")).files : {};
  for (const [file, hash] of files) {
    if (previousFiles[file] && previousFiles[file] !== hash) {
      throw new Error(`Existing immutable image differs: ${file}. Publish changed image recipes under a new directory version.`);
    }
  }

  const directories = new Map<string, [string, string][]>();
  for (const [file, hash] of files.filter(([path]) => !previousFiles[path])) {
    const directory = file.slice(0, file.lastIndexOf("/") + 1);
    const entries = directories.get(directory) ?? [];
    entries.push([file, hash]);
    directories.set(directory, entries);
  }
  async function inventory(directory: string) {
    const list = await request(storage + directory, response => response.json(), { headers: access }, true) as
      { ObjectName: string; Checksum?: string }[] | undefined;
    if (list && !Array.isArray(list)) throw new Error(`Invalid Bunny inventory for ${directory}`);
    return new Map((list ?? []).map(object => {
      const checksum = object.Checksum?.toLowerCase();
      return [object.ObjectName, checksum && releaseHash.test(checksum) ? checksum : undefined];
    }));
  }
  const pending = directories.entries();
  async function worker() {
    for (const [folder, entries] of pending) {
      const existing = await inventory(folder);
      const newFiles: [string, string][] = [];
      for (const [file, hash] of entries) {
        const name = file.slice(folder.length);
        if (existing.has(name)) {
          const recorded = existing.get(name) ?? sha256(await getStored(file) ?? Buffer.alloc(0));
          if (recorded !== hash) throw new Error(`Existing immutable image differs: ${file}`);
          continue;
        }
        const bytes = await readFile(join(directory, file));
        if (sha256(bytes) !== hash) throw new Error(`Local checksum mismatch for ${file}`);
        await put(file, bytes, hash);
        newFiles.push([file, hash]);
      }
      if (!newFiles.length) continue;
      const stored = await inventory(folder);
      for (const [file, hash] of newFiles) {
        const recorded = stored.get(file.slice(folder.length)) ?? sha256(await getStored(file) ?? Buffer.alloc(0));
        if (recorded !== hash) throw new Error(`Bunny checksum mismatch for ${file}`);
        uploaded++;
        if (uploaded % 250 === 0) console.log(`Verified ${uploaded} new Bunny images`);
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));

  if (previousId !== release) await putVerified(manifestPath, Buffer.from(text), release);
  const probe = files.find(([path]) => path.startsWith("assets/cover-")) ?? files[0];
  for (const [path, hash] of [probe, [manifestPath, release]]) {
    const bytes = await request(galleryImageBase + path, async response => Buffer.from(await response.arrayBuffer()));
    if (!bytes || sha256(bytes) !== hash) {
      throw new Error(`Public CDN checksum mismatch for ${path}`);
    }
  }

  if (previousId !== release) {
    const pointer = Buffer.from(JSON.stringify({ release }));
    await putVerified("current.json", pointer, sha256(pointer));
  }
  return { release, uploaded, files: files.length, changed: previousId !== release };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await publishGalleryImages(process.argv[2], process.env.BUNNY_GALLERY_STORAGE_KEY ?? "");
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `release=${result.release}\nchanged=${result.changed}\n`);
  }
}
