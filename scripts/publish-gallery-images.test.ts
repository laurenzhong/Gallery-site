import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { galleryImageDirectory, galleryImageFile } from "../src/lib/galleryImagePaths.ts";
import { homePreviewSource } from "./build-entry-images.ts";
import { avifWidths } from "./build-published-prints.ts";
import { galleryImageChecksums, verifyImageReferences } from "./gallery-image-manifest.ts";
import type { GalleryImageRelease } from "./gallery-image-release.ts";
import { publishGalleryImages } from "./publish-gallery-images.ts";

const file = "assets/cover-480-0123456789ab.avif";
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("completes the AVIF cover widths without enlarging small originals or changing full-size recipes", () => {
  assert.deepEqual(avifWidths(2340), { archive: [480, 640, 960, 1400], detail: [1200, 1400, 1600, 1920] });
  assert.deepEqual(avifWidths(1669).detail, [1200, 1400, 1600, 1669]);
  assert.deepEqual(avifWidths(1024), { archive: [480, 640, 960, 1024], detail: [] });
  assert.deepEqual(avifWidths(576), { archive: [480, 576], detail: [] });
  assert.deepEqual(avifWidths(90), { archive: [90], detail: [] });
});

test("keeps lightweight preview sources and handles a detailed or narrow replacement cover", () => {
  const heavy = (width: number) => ({ width, source: Buffer.alloc(70000) });
  const images = [480, 640, 800, 960, 1200].map(heavy);
  assert.equal(homePreviewSource(images, 3000)?.width, 640);
  images[2].source = Buffer.alloc(20000);
  assert.equal(homePreviewSource(images, 3000)?.width, 800);
  assert.equal(homePreviewSource([heavy(300)], 300)?.width, 300);
});

test("checks new file headers and dimensions but keeps verified immutable variants", async t => {
  const directory = await mkdtemp(join(tmpdir(), "gallery-check-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, "assets"));
  const create = (width: number) => sharp({ create: { width, height: 32, channels: 3, background: "black" } });
  await writeFile(join(directory, file), await create(480).webp().toBuffer());
  await assert.rejects(galleryImageChecksums(directory), /Invalid image format/);
  await writeFile(join(directory, file), await create(240).avif().toBuffer());
  await assert.rejects(galleryImageChecksums(directory), /width/);
  assert.deepEqual(await galleryImageChecksums(directory, path => path === file), {});
  const bytes = await create(480).avif().toBuffer();
  await writeFile(join(directory, file), bytes);
  assert.deepEqual(await galleryImageChecksums(directory), { [file]: hash(bytes) });
});

test("requires referenced files and the right preview without requiring optional sizes", async () => {
  const thumb = "assets/prints-v1/abcd-320x200.jpg/320.webp";
  const src = "https://cdn.sanity.io/images/test/production/abcd-320x200.jpg";
  const preview = await sharp({ create: { width: 96, height: 60, channels: 3, background: "black" } }).webp().toBuffer();
  const release: GalleryImageRelease = {
    schema: 1, project: "test", dataset: "production", pageContentMode: "published",
    files: { [thumb]: hash(preview) }, prints: { "abcd-320x200.jpg": [320] },
    archiveAvifs: {}, printAvifs: {}, archiveGridWebps: {}, homeGalleryJpegs: {},
    entry: {
      mirror: { src, type: "image/webp", srcset: galleryImageFile(thumb) + " 320w", fallback: galleryImageFile(thumb) },
      coverFrame: { src, image: preview.toString("base64") },
      printPreviews: {}, homeFormats: {}, balconyImages: { photos: [] },
    },
  };
  await verifyImageReferences(release);
  await assert.rejects(verifyImageReferences({ ...release, files: {} }), /missing file/);
  release.entry.printPreviews["abcd-320x200.jpg"] = preview.toString("base64");
  await assert.rejects(verifyImageReferences(release), /Invalid image format/);
  release.entry.printPreviews = {};
  release.entry.coverFrame!.src += "-old";
  await assert.rejects(verifyImageReferences(release), /does not match/);
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "gallery-publish-"));
  const objects = new Map<string, Uint8Array>();
  const writes: string[] = [];
  let damaged: string | undefined;
  const fetcher = (async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname.split(`/${galleryImageDirectory}/`)[1];
    if (url.hostname === "sg.storage.bunnycdn.com") assert.equal(new Headers(options.headers).get("AccessKey"), "test-key");
    else assert.equal(new Headers(options.headers).has("AccessKey"), false);
    if (options.method === "PUT") {
      const bytes = options.body as Uint8Array;
      assert.equal(new Headers(options.headers).get("Checksum"), hash(bytes).toUpperCase());
      writes.push(path);
      objects.set(path, path === damaged ? Buffer.from("corrupt") : bytes);
      return new Response(null, { status: 201 });
    }
    if (path.endsWith("/")) {
      const entries = [...objects].flatMap(([name, bytes]) => {
        const relative = name.slice(path.length);
        return name.startsWith(path) && !relative.includes("/") ? [{ ObjectName: relative, Checksum: hash(bytes) }] : [];
      });
      return entries.length ? Response.json(entries) : new Response(null, { status: 404 });
    }
    const bytes = objects.get(path);
    return bytes ? new Response(Buffer.from(bytes)) : new Response(null, { status: 404 });
  }) as typeof fetch;
  await mkdir(dirname(join(directory, file)), { recursive: true });
  async function writeImage(bytes: Buffer, path = file) {
    await writeFile(join(directory, path), bytes);
    await writeFile(join(directory, "release.json"), JSON.stringify({
      schema: 1, project: "zj2ik922", dataset: "production", pageContentMode: "published",
      prints: {}, homeGalleryJpegs: {}, archiveGridWebps: {}, archiveAvifs: {}, printAvifs: {},
      entry: { printPreviews: {}, homeFormats: {}, balconyImages: { photos: [] } },
      files: { [path]: hash(bytes) },
    }));
  }
  return { directory, objects, writes, writeImage, damage: (path: string) => { damaged = path; },
    publish: () => publishGalleryImages(directory, "test-key", fetcher) };
}

test("activates a release only after verifying the images and manifest, then skips unchanged uploads", async t => {
  const f = await fixture();
  t.after(() => rm(f.directory, { recursive: true, force: true }));
  await f.writeImage(Buffer.from("first"));
  const first = await f.publish();
  assert.deepEqual(f.writes, [file, `releases/${first.release}.json`, "current.json"]);
  assert.equal(first.uploaded, 1);
  assert.equal((await f.publish()).changed, false);
  assert.equal(f.writes.length, 3);
});

test("keeps the last active release if a new upload is corrupt or would overwrite an immutable URL", async t => {
  const f = await fixture();
  t.after(() => rm(f.directory, { recursive: true, force: true }));
  await f.writeImage(Buffer.from("first"));
  await f.publish();
  const pointer = f.objects.get("current.json");
  await f.writeImage(Buffer.from("replacement"));
  await assert.rejects(f.publish(), /Existing immutable image differs/);
  const next = "assets/cover-640-0123456789ab.avif";
  await f.writeImage(Buffer.from("next"), next);
  f.damage(next);
  await assert.rejects(f.publish(), /checksum mismatch/);
  assert.equal(f.objects.get("current.json"), pointer);
});
