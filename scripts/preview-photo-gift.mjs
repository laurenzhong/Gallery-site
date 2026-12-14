// Local proof only. This command never reads credentials or contacts Gmail.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { loadGiftSignatures, renderGift } from "../server/photo-gift-art.mjs";
import { buildMessage } from "../server/photo-gift-mail.mjs";

const [source, directory, settings] = process.argv.slice(2);
if (!source) throw new Error("Usage: npm run gift:preview -- image.jpg [output-directory] [letter.json]");
const output = resolve(directory || ".qa/photo-gift-proof");
const photo = settings ? JSON.parse(await readFile(settings, "utf8")) : {
  id: "proof", title: "摄影作品", filename: "Ethan-Proof.jpg",
};
const env = process.env;
const local = !env.CI && !env.VERCEL && !env.VERCEL_ENV &&
  env.PHOTO_GIFT_SIGNATURE === undefined && env.PHOTO_GIFT_SIGNATURE_SMALL === undefined;
const signatures = await loadGiftSignatures(env, local ? {
  black: await readFile(new URL("../server/assets/ethan/Ethan-Black.svg", import.meta.url)),
  small: await readFile(new URL("../server/assets/ethan/Ethan-Small.svg", import.meta.url)),
} : undefined);
const artwork = await renderGift(await readFile(source), signatures);
const message = buildMessage({ to: "visitor@example.invalid", photo, ...artwork });
await mkdir(output, { recursive: true });
const files = { "photo.jpg": artwork.attachment, "preview.jpg": artwork.preview, "letter.eml": message };
for (const [name, bytes] of Object.entries(files)) {
  await writeFile(join(output, name), bytes, { flag: "wx" });
  console.log(name, bytes.length, "bytes");
}
console.log("本机校样，未连接邮箱。", output);
