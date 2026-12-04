import { watchHomepagePhoto } from "./lib/homepagePhotos";

const stop: (() => void)[] = [];
for (const image of document.querySelectorAll<HTMLImageElement>("#photography img[data-home-src]")) {
  const { homeSrc, homeSrcset } = image.dataset;
  stop.push(watchHomepagePhoto(image, image.hasAttribute("data-home-rail"), load => {
    if (load) {
      image.loading = "eager";
      if (homeSrcset) image.srcset = homeSrcset;
      if (homeSrc) image.src = homeSrc;
    } else {
      image.removeAttribute("srcset");
      image.removeAttribute("src");
    }
  }));
}

window.__releaseHomepagePhotos = () => {
  const active = new Set([...document.querySelectorAll<HTMLImageElement>("#photography img[data-home-src][src]")]
    .map(image => image.dataset.homeSrc!));
  stop.forEach(release => release());
  return active;
};

