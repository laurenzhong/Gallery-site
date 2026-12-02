import { createHash } from "node:crypto";

export function previewRule(asset, bytes) {
  return `.plants-reference-photo[data-print="${asset}"]{background:center/cover no-repeat url(data:image/avif;base64,${bytes})}`;
}

export function homePreviewSheet(previews) {
  const entries = Object.entries(previews);
  if (!entries.length) return;
  const source = entries
    .map(([asset, bytes]) => previewRule(asset, bytes))
    .join("");
  const digest = createHash("sha256").update(source).digest("hex").slice(0, 16);
  return { fileName: `assets/home-print-previews-${digest}.css`, source };
}
