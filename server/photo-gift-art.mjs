import { gunzipSync } from "node:zlib";
import sharp from "sharp";

const paper = "#FBF9F3";
const maxSignatureBytes = 32 * 1024;

function unpack(value) {
  if (typeof value !== "string" || !value || value.length > 48 * 1024) throw new Error("Missing signature");
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw new Error("Invalid signature encoding");
  return gunzipSync(bytes, { maxOutputLength: maxSignatureBytes });
}

async function validateSignature(bytes) {
  // Only self-contained vector shapes. Reject XML declarations, references,
  // scripts, embedded images, styles and empty or opaque canvases.
  if (!Buffer.isBuffer(bytes) || bytes.length > maxSignatureBytes) throw new Error("Invalid signature size");
  const svg = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  if (!/^<svg\b/.test(svg) || !svg.endsWith("</svg>") ||
      /<(?!(?:\/?(?:svg|title|g|path|rect|line|circle|ellipse|polygon|polyline)\b))/.test(svg) ||
      /&|(?:href|src|style|on\w+)\s*=|url\s*\(/i.test(svg)) throw new Error("Unsafe signature");
  const image = sharp(bytes, { limitInputPixels: 4_000_000 });
  const { format, width, height } = await image.metadata();
  if (format !== "svg" || height > width / 2 || height < width / 10) throw new Error("Invalid signature shape");
  const alpha = await image.resize(128).ensureAlpha().extractChannel("alpha").raw().toBuffer();
  if (!alpha.includes(0) || !alpha.some(a => a > 64)) throw new Error("Invalid signature artwork");
}

// Only the local proof command can pass private files. Production has no file
// fallback. Do not propagate parser errors that could contain the artwork.
export async function loadGiftSignatures(env = process.env, local) {
  try {
    const black = local?.black ?? unpack(env.PHOTO_GIFT_SIGNATURE);
    const small = local?.small ?? unpack(env.PHOTO_GIFT_SIGNATURE_SMALL);
    await Promise.all([validateSignature(black), validateSignature(small)]);
    return { black, small };
  } catch {
    throw new Error("Photo gift signatures missing or invalid");
  }
}

// Border sizes are relative to the oriented photo's width, including on portraits.
function fitWidth({ width, height }, edge) {
  return Math.floor(Math.min(width, edge / 1.1, edge / (height / width + 0.17)));
}

async function frame(photo, edge, signatureSvg) {
  const { width, height } = photo.info;
  const left = Math.round(width * 0.05);
  const right = Math.round(width * 0.1) - left;
  // The resized height and paper margin can both round up by half a pixel.
  const bottom = Math.min(edge - height, Math.round(width * 0.17)) - left;
  const signature = await sharp(signatureSvg)
    .resize({ width: Math.round(width * 0.15) })
    .png()
    .toBuffer({ resolveWithObject: true });

  return sharp(photo.data, { raw: photo.info })
    .extend({ top: left, bottom, left, right, background: paper })
    .composite([{
      input: signature.data,
      left: left + width - signature.info.width,
      top: left + height + Math.round((bottom - signature.info.height) / 2),
    }])
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
}

async function jpeg(card, maxBytes) {
  // Work from lossless pixels on each pass. On very noisy images, trade some
  // resolution for a clean signature rather than forcing JPEG quality too low.
  const input = sharp(card.data, { raw: card.info });
  let width = card.info.width;
  for (const quality of [91, 83, 80, 80]) {
    const bytes = await input.clone().resize({ width }).jpeg({ quality }).toBuffer();
    if (bytes.length <= maxBytes) return bytes;
    if (quality !== 91) width = Math.floor(width * 0.94 * Math.sqrt(maxBytes / bytes.length));
  }
  throw new Error("Photo gift exceeds the JPEG size limit");
}

export async function renderGift(sourceBuffer, signatures) {
  if (!Buffer.isBuffer(sourceBuffer) || !sourceBuffer.length || sourceBuffer.length > 32_000_000) {
    throw new Error("Invalid photo gift source");
  }
  const input = sharp(sourceBuffer, { limitInputPixels: 64_000_000 });
  const metadata = await input.metadata();
  const width = fitWidth(metadata.autoOrient, 3000);
  if (!["jpeg", "png", "webp", "heif"].includes(metadata.format) ||
      metadata.pages > 1 || width < 100 || metadata.autoOrient.height < 100) {
    throw new Error("Unsupported photo gift source");
  }

  // Decode only once. Passing raw sRGB pixels to the next stage also discards
  // source EXIF, GPS, camera serials, profiles and embedded thumbnails.
  const photo = await input.autoOrient()
    .resize({ width, withoutEnlargement: true })
    .flatten({ background: paper })
    .toColourspace("srgb")
    .timeout({ seconds: 8 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const small = await sharp(photo.data, { raw: photo.info })
    .resize({ width: fitWidth(photo.info, 900), withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const marks = signatures ?? await loadGiftSignatures();
  const attachment = await jpeg(await frame(photo, 3000, marks.black), 2_000_000);
  const preview = await jpeg(await frame(small, 900, marks.small), 180_000);
  return { attachment, preview };
}
