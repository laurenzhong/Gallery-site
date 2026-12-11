import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { galleryImageDirectory } from "../src/lib/galleryImagePaths.ts";
import { publishGalleryImages } from "./publish-gallery-images.ts";

const file = "assets/cover-480-0123456789ab.avif";
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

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
