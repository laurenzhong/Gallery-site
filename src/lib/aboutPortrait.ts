import { imageSrcSet, sizedImageUrl } from "./imageUrl.ts";
import { photoDeliveryUrl } from "./photoDelivery.ts";

// These renditions belong to this exact published asset. A replacement in
// Studio uses the image CDN as soon as its new site settings arrive.
const bundledAsset = "https://cdn.sanity.io/images/zj2ik922/production/0813188c3df9a170c80cf8acd6f19de54ebfeff5-1080x1620.webp";
const sizes = "(max-width: 460px) 60vw, 260px";

const aboutRenditions = [
  [260, "e6ee16ad"], [520, "b56e3142"], [780, "c44c5ecd"], [1080, "4cd24a15"],
] as const;

export function bundledAboutPortrait(useCdn?: boolean) {
  const rendition = (width: number, hash: string) => photoDeliveryUrl(`/assets/about-${width}-${hash}.webp`, useCdn);
  return {
    src: rendition(...aboutRenditions[1]),
    srcSet: aboutRenditions.map(([width, hash]) => `${rendition(width, hash)} ${width}w`).join(", "),
    sizes,
  };
}

export function aboutPortraitSources(src: string) {
  if (src.split("?")[0] === bundledAsset) return bundledAboutPortrait();
  return { src: sizedImageUrl(src, 520, 85), srcSet: imageSrcSet(src, [260, 520, 780, 1040], 85), sizes };
}
