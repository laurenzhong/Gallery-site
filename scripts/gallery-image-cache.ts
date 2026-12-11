import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = "node_modules/.cache/gallery/encoded-v1";

export async function cachedGalleryImage(key: string, generate: () => Promise<Buffer>): Promise<Buffer> {
  const name = createHash("sha256").update(key).digest("hex");
  const path = join(directory, name);
  const cached = await readFile(path).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (cached?.length) return cached;
  const bytes = await generate();
  const temporary = path + "." + randomUUID();
  await mkdir(directory, { recursive: true });
  await writeFile(temporary, bytes);
  await rename(temporary, path);
  return bytes;
}
