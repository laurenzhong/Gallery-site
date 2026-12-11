import sharp from "sharp";

const ASSET = /^[a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp)$/i;
const WIDTHS = new Set([320, 480, 640, 960, 1200, 1400, 1600, 1920, 2200, 2340, 2400]);

export default async function handler(request, response) {
  const asset = String(request.query.asset ?? "");
  const width = Number(request.query.w);
  const quality = Math.min(90, Math.max(70, Number(request.query.q) || 75));
  const jpegFallback = request.query.format === "jpeg";
  if (!ASSET.test(asset) || !WIDTHS.has(width)) {
    response.status(400).json({ error: "Unsupported photo rendition" });
    return;
  }
  try {
    // Encoding a 2400px AVIF in a cold function exceeded the 30s limit. Cap the
    // generated pixels at 1920 and lower the effort for the large sizes; the
    // immutable URL still describes the requested slot.
    const targetWidth = Math.min(width, 1920);
    const source = await fetch(
      `https://cdn.sanity.io/images/zj2ik922/production/${asset}?w=${targetWidth}&q=96&fm=jpg&fit=max`,
      { headers: { accept: "image/jpeg" }, signal: AbortSignal.timeout(15000) },
    );
    if (!source.ok) throw new Error(`Source HTTP ${source.status}`);
    const input = Buffer.from(await source.arrayBuffer());
    const image = sharp(input);
    const bytes = jpegFallback
      ? await image.jpeg({ quality: 90, progressive: true }).toBuffer()
      : await image.avif({ quality, effort: targetWidth >= 1400 ? 2 : 4 }).toBuffer();
    response.setHeader("Content-Type", jpegFallback ? "image/jpeg" : "image/avif");
    response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    response.setHeader("Vercel-CDN-Cache-Control", "public, s-maxage=31536000, stale-while-revalidate=86400");
    response.status(200).send(bytes);
  } catch (error) {
    response.status(502).json({ error: String(error.message || error) });
  }
}
