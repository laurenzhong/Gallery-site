import { imageSrcSet, sizedImageUrl } from "./imageUrl.ts";

// These renditions belong to this exact published asset. A replacement in
// Studio uses the image CDN as soon as its new site settings arrive.
const bundledAsset = "https://cdn.sanity.io/images/zj2ik922/production/0813188c3df9a170c80cf8acd6f19de54ebfeff5-1080x1620.webp";
const sizes = "(max-width: 460px) 60vw, 260px";

export const bundledAboutPortrait = {
  src: "/assets/about-520-b56e3142.webp",
  srcSet: [
    "/assets/about-260-e6ee16ad.webp 260w",
    "/assets/about-520-b56e3142.webp 520w",
    "/assets/about-780-c44c5ecd.webp 780w",
    "/assets/about-1080-4cd24a15.webp 1080w",
  ].join(", "),
  sizes,
};

export function aboutPortraitSources(src: string) {
  if (src.split("?")[0] === bundledAsset) return bundledAboutPortrait;
  return { src: sizedImageUrl(src, 520, 85), srcSet: imageSrcSet(src, [260, 520, 780, 1040], 85), sizes };
}
