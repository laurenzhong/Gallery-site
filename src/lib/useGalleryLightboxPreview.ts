import { useEffect, useState } from "react";
import type { Photo } from "../data/photos";
import { publishedAssetName } from "./imageUrl";

export function useGalleryLightboxPreview(photo?: Photo) {
  const asset = photo && publishedAssetName(photo.src);
  const [frame, setFrame] = useState<{ asset: string; src: string }>();

  useEffect(() => {
    if (!asset) return;
    const thumb = document.querySelector(`.plants-reference-photo[data-print="${CSS.escape(asset)}"]`);
    if (!thumb) return;
    const background = getComputedStyle(thumb).backgroundImage;
    const src = /^url\("(data:image\/avif;base64,[a-zA-Z0-9+/=]+)"\)$/.exec(background)?.[1];
    if (!src) return;
    let current = true;
    const image = new Image();
    image.src = src;
    image.decode().then(() => {
      if (current && image.naturalWidth > 0) setFrame({ asset, src });
    }).catch(() => { /* The original photo loader handles a missing preview. */ });
    return () => { current = false; };
  }, [asset]);

  return photo && frame && frame.asset === asset ? { photoId: photo.id, src: frame.src } : undefined;
}
