// Deliberately read the fixed Studio document anonymously, without the API CDN.
// Never fall back to a different settings document, a draft or the full library.
const catalogQuery = `*[_id == "siteSettings-main" && _type == "siteSettings" && photoGift.enabled == true][0]{
  "items": photoGift.items[0...12][enabled == true]{
    note, question, filename,
    "photo": photo->{
      _id, _type, title, altText, isHidden, isPrivate, visibility,
      "categoryId": category._ref, "category": category->{_id, isVisible},
      "asset": image.asset->{_id, _type, url}
    }
  }
}`;

const publicId = /^[a-zA-Z0-9_-]{1,128}$/;
const assetId = /^image-([a-f0-9]{40})-([1-9]\d{0,5}x[1-9]\d{0,5})-(jpg|jpeg|png|webp)$/;
const attachmentName = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}\.jpg$/;

function plainText(value, limit) {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim()).slice(0, limit).join("");
}

function normalizeCatalog(items, base) {
  const seen = new Set();
  const catalog = [];
  for (const item of items) {
    const photo = item?.photo;
    const id = photo?._id;
    // Dotted IDs include drafts, releases and private Sanity documents.
    if (photo?._type !== "photo" || typeof id !== "string" || !publicId.test(id) || seen.has(id)) continue;
    if (photo.isHidden || photo.isPrivate || photo.visibility === "private") continue;
    if (photo.categoryId != null && (!publicId.test(photo.categoryId) ||
        photo.category?._id !== photo.categoryId || photo.category.isVisible === false)) continue;
    const title = plainText(photo.title, 160);
    const asset = photo.asset;
    const match = asset?._type === "sanity.imageAsset" && assetId.exec(asset._id);
    if (!match || !title) continue;
    const [, hash, size, format] = match;
    const source = base + hash + "-" + size + "." + format;
    if (asset.url !== source) continue;
    seen.add(id);
    catalog.push({
      id, title, alt: plainText(photo.altText, 320) || title,
      note: plainText(item.note, 400), question: plainText(item.question, 140),
      filename: typeof item.filename === "string" && attachmentName.test(item.filename)
        ? item.filename : "Ethan-" + hash.slice(0, 12) + ".jpg",
      url: source + "?w=3000&fit=max&q=95&fm=jpg",
    });
  }
  return catalog;
}

export async function readCatalog({ env = process.env, fetchImpl = fetch } = {}) {
  const project = env.SANITY_STUDIO_PROJECT_ID || env.VITE_SANITY_PROJECT_ID;
  const dataset = env.SANITY_STUDIO_DATASET || env.VITE_SANITY_DATASET || "production";
  if (!project || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(project) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(dataset)) return [];
  const endpoint = new URL(`https://${project}.api.sanity.io/v2025-02-19/data/query/${dataset}`);
  endpoint.searchParams.set("perspective", "published");
  endpoint.searchParams.set("query", catalogQuery);
  const response = await fetchImpl(endpoint.href, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Photo gift catalog unavailable");
  const { result } = await response.json();
  if (!Array.isArray(result?.items)) return [];
  return normalizeCatalog(result.items, `https://cdn.sanity.io/images/${project}/${dataset}/`);
}
