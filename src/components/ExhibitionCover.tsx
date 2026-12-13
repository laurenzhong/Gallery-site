import { useContext, type ImgHTMLAttributes } from "react";
import { coverPrints, imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { GalleryThumbnail, HomepagePhotoLoading } from "./GalleryThumbnail";

type Props = Pick<ImgHTMLAttributes<HTMLImageElement>, "loading" | "fetchPriority" | "decoding" | "onLoad" | "onError" | "className"> & {
  cover: string;
  sizes: string;
  width: number;
  height: number;
};

// Use the same resource on the homepage, programme and exhibition opening.
export function ExhibitionCover({ cover, sizes, width, height, ...props }: Props) {
  const prints = coverPrints(cover);
  const homepage = useContext(HomepagePhotoLoading);
  const image = {
    ...props, alt: "", width, height, sizes,
    srcSet: prints?.fallback ?? imageSrcSet(cover, [480, 640, 960, 1400, 1920]),
    src: sizedImageUrl(cover, 1400),
  };
  if (homepage) {
    return <GalleryThumbnail {...image} homepageSlot="exhibition" homepageAvif={prints?.avif} data-exhibition-cover="" />;
  }
  return (
    <picture>
      {prints?.avif && <source type="image/avif" srcSet={prints.avif} sizes={sizes} data-print-avif="" />}
      <img {...image} />
    </picture>
  );
}
