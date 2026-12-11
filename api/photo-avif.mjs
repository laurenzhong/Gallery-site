const ASSET = /^[a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp)$/i;
const WIDTHS = new Set([320, 480, 640, 960, 1200, 1400, 1600, 1920, 2200, 2340, 2400]);

export default function handler(request, response) {
  const asset = String(request.query.asset ?? "");
  const width = Number(request.query.w);
  const quality = Math.min(90, Math.max(70, Number(request.query.q) || 75));
  const jpegFallback = request.query.format === "jpeg";
  if (!ASSET.test(asset) || !WIDTHS.has(width)) {
    response.status(400).json({ error: "Unsupported photo rendition" });
    return;
  }
  // Older pages and bookmarks can still contain this URL.
  const format = jpegFallback ? "fm=pjpg" : "auto=format";
  response.setHeader("Location", `/gallery-media/${asset}?w=${Math.min(width, 1920)}&q=${jpegFallback ? 90 : quality}&${format}&fit=max`);
  response.setHeader("Cache-Control", "public, max-age=300");
  response.status(307).end();
}
