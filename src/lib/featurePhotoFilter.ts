// Keep the Studio login and basic schema independent of archive metadata.
export const visiblePhoto = "isHidden != true && category->isVisible != false && defined(image.asset->url)";
