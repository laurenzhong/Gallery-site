import { watchHomepagePhoto } from "./lib/homepagePhotos";

const stop: (() => void)[] = [];
// Leave speculative downloads to the interactive queue so the document
// handoff cannot spend the idle budget twice.
for (const image of document.querySelectorAll<HTMLImageElement>("#photography img[data-home-src]")) {
  const { homeSrc, homeSrcset } = image.dataset;
  stop.push(watchHomepagePhoto(image, image.hasAttribute("data-home-rail"), () => {
    image.loading = "eager";
    // Select the supported format before assigning the img fallback.
    const source = image.previousElementSibling;
    if (source instanceof HTMLSourceElement && source.dataset.homeAvif) source.srcset = source.dataset.homeAvif;
    if (homeSrcset) image.srcset = homeSrcset;
    if (homeSrc) image.src = homeSrc;
  }, { prefetch: false }));
}

window.__releaseHomepagePhotos = () => {
  const active = new Map<string, HomepagePhotoSource>();
  for (const image of document.querySelectorAll<HTMLImageElement>("#photography img[data-home-slot][src]")) {
    const { homeSlot, homeSrc, homeSrcset } = image.dataset;
    if (!homeSlot || !homeSrc) continue;
    const source = image.previousElementSibling;
    active.set(homeSlot, {
      src: homeSrc,
      srcSet: homeSrcset,
      sizes: image.getAttribute("sizes") ?? undefined,
      // The error handler may already have switched this picture to JPEG.
      avifFailed: source instanceof HTMLSourceElement && !!source.dataset.homeAvif && !source.srcset,
    });
  }
  stop.forEach(release => release());
  return active;
};

