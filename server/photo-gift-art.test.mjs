import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { loadGiftSignatures, renderGift } from "./photo-gift-art.mjs";

const sea = "#123456";
// Abstract test geometry. No test reads real artwork, files or environment values.
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><path d="M20 75L150 25L280 75Z"/></svg>';
const encoded = value => gzipSync(value).toString("base64");
const signatureEnv = { PHOTO_GIFT_SIGNATURE: encoded(svg), PHOTO_GIFT_SIGNATURE_SMALL: encoded(svg) };
const signatures = await loadGiftSignatures(signatureEnv);

test("signature inputs must be bounded, transparent, self-contained gzip/base64 SVGs", async () => {
  for (const value of [
    undefined, "", "not gzip", Buffer.from(svg).toString("base64"), encoded("not SVG"),
    encoded(svg + " ".repeat(32 * 1024)), encoded(svg.replace("<path", "<image href='file:///blocked'/><path")),
    encoded(svg.replace("<path", "<script/><path")), encoded(svg.replace(/<path[^>]+>/, "")),
  ]) {
    await assert.rejects(loadGiftSignatures({ ...signatureEnv, PHOTO_GIFT_SIGNATURE_SMALL: value }),
      { message: "Photo gift signatures missing or invalid" });
  }
  assert.deepEqual(signatures.black, Buffer.from(svg));
});

function canvas(width, height) {
  return sharp({ create: { width, height, channels: 3, background: sea } });
}

async function verifyCard(buffer, maxEdge, maxBytes) {
  const image = sharp(buffer);
  const metadata = await image.metadata();
  assert.equal(metadata.format, "jpeg");
  assert.equal(metadata.space, "srgb");
  assert.ok(!metadata.exif && !metadata.xmp && !metadata.icc && !metadata.orientation);
  assert.ok(buffer.length <= maxBytes && Math.max(metadata.width, metadata.height) <= maxEdge);

  const { width, height } = metadata;
  const pixels = await image.raw().toBuffer();
  const red = (x, y) => pixels[(y * width + x) * 3];
  const inset = Math.round(width / 22);
  const lower = height - Math.round(width * 0.12 / 1.1);
  const right = width - inset;

  // The four outside edges stay warm white. The photograph reaches close to
  // the inner edge; no signature, web address or caption overlaps the image.
  assert.ok(pixels.subarray(0, 3).every((v, index) => Math.abs(v - [251, 249, 243][index]) < 6));
  assert.ok(red(inset - 8, inset + 8) > 230 && red(inset + 8, inset - 8) > 230);
  assert.ok(red(right + 8, lower - 8) > 230 && red(inset + 8, lower + 8) > 230);
  assert.ok(red(inset + 8, inset + 8) < 80 && red(right - 8, lower - 8) < 80);

  let marks = 0;
  for (let y = lower + 5; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (red(x, y) > 185) continue;
      assert.ok(x >= right - width * 0.15 && x <= right);
      assert.ok(Math.abs(y - (lower + height) / 2) < width * 0.03);
      marks++;
    }
  }
  assert.ok(marks > 20, "Visible ink in the lower right margin");
}

test("landscape fills a 3000 px signed card and a 900 px CID preview", async () => {
  const source = await canvas(3300, 2200).jpeg().toBuffer();
  const { attachment, preview } = await renderGift(source, signatures);
  assert.equal((await sharp(attachment).metadata()).width, 3000);
  assert.equal((await sharp(preview).metadata()).width, 900);
  await verifyCard(attachment, 3000, 2_000_000);
  await verifyCard(preview, 900, 180_000);
});

test("EXIF rotation precedes framing, private metadata is stripped and smaller originals stay at 1x", async () => {
  const source = await canvas(1200, 600)
    .withMetadata({ orientation: 6 })
    .withExif({ IFD0: { Artist: "Private metadata", Model: "Camera model" } })
    .jpeg().toBuffer();
  assert.ok((await sharp(source).metadata()).exif);
  const { attachment, preview } = await renderGift(source, signatures);
  const { width, height } = await sharp(attachment).metadata();
  assert.deepEqual([width, height], [660, 1302]);
  await verifyCard(attachment, 3000, 2_000_000);
  await verifyCard(preview, 900, 180_000);
});

test("portrait rounding of a half-pixel photo and margin cannot exceed the edge limit", async () => {
  const source = await canvas(800, 3064).jpeg().toBuffer();
  const { attachment, preview } = await renderGift(source, signatures);
  assert.ok((await sharp(attachment).metadata()).height <= 3000);
  assert.ok((await sharp(preview).metadata()).height <= 900);
});

test("high-entropy images stay within both mail size limits", async () => {
  const raw = { width: 2000, height: 2000, channels: 3 };
  const source = await sharp(randomBytes(raw.width * raw.height * raw.channels), { raw }).png().toBuffer();
  const { attachment, preview } = await renderGift(source, signatures);
  assert.ok(attachment.length <= 2_000_000 && preview.length <= 180_000);
  assert.ok((await sharp(attachment).metadata()).width > 1000);
});

test("an invalid or non-photo input cannot become a gift", async () => {
  await assert.rejects(renderGift(Buffer.alloc(0), signatures));
  await assert.rejects(renderGift(Buffer.from("invalid jpeg"), signatures));
  await assert.rejects(renderGift(Buffer.from('<svg width="500" height="500"></svg>'), signatures));
});
