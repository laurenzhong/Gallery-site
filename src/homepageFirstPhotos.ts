import { watchHomepagePhoto } from "./lib/homepagePhotos";

const stop: (() => void)[] = [];
for (const image of document.querySelectorAll<HTMLImageElement>("#photography img[data-home-src]")) {
  const { homeSrc, homeSrcset } = image.dataset;
  stop.push(watchHomepagePhoto(image, image.hasAttribute("data-home-rail"), () => {
    image.loading = "eager";
    if (homeSrcset) image.srcset = homeSrcset;
    if (homeSrc) image.src = homeSrc;
  }));
}

window.__releaseHomepagePhotos = () => {
  const active = new Map<string, HomepagePhotoSource>();
  for (const image of document.querySelectorAll<HTMLImageElement>("#photography img[data-home-slot][src]")) {
    const { homeSlot, homeSrc, homeSrcset } = image.dataset;
    if (!homeSlot || !homeSrc) continue;
    active.set(homeSlot, {
      src: homeSrc,
      srcSet: homeSrcset,
      sizes: image.getAttribute("sizes") ?? undefined,
    });
  }
  stop.forEach(release => release());
  return active;
};

