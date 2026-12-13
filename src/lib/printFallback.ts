export function retryPublishedPrint(event: Event, externalImages: string) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const failed = image.currentSrc || image.src;
  const prefix = (failed.startsWith(externalImages) ? externalImages : window.location.origin + "/") + "assets/prints-v1/";
  if (!failed.startsWith(prefix)) return;
  const parts = /^([a-f0-9]+-\d+x\d+\.(?:jpe?g|png|webp))\/(\d+)\.(jpg|(?:[a-f0-9]{12}\.)?webp|(?:(?:[a-f0-9]{12}|q75)\.)?avif)$/i.exec(failed.slice(prefix.length));
  if (!parts) return;
  const [, asset, width, format] = parts;
  const quality = format === "jpg" || format.endsWith(".webp") ? 90 : format.endsWith(".avif") ? 82 : 84;
  const fallback = `/gallery-media/${asset}?w=${width}&q=${quality}&auto=format&fit=max`;
  // Let the component receive onError only if the original delivery path also fails.
  event.stopImmediatePropagation();
  if (image.parentElement?.tagName === "PICTURE") {
    const avif = image.parentElement.querySelector("source[data-print-avif][srcset]");
    if (avif && format.endsWith("avif") && (image.srcset || image.getAttribute("src"))) {
      // Retry the published JPEG/WebP directly before asking the image proxy.
      avif.removeAttribute("srcset");
      return;
    }
    for (const source of image.parentElement.querySelectorAll("source")) {
      if (source.srcset.includes("assets/prints-v1/")) source.removeAttribute("srcset");
    }
  }
  image.removeAttribute("srcset");
  image.src = fallback;
}
