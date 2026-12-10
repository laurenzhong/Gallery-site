import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Photo } from "../data/photos";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import "./panoramaGallery.css";

const panelCount = 5;
const imageWidths = [640, 960, 1280, 1600, 1920, 2400, 2800];
const imageSizes = "(max-width: 720px) clamp(560px, 195vw, 980px), (max-width: 1192px) calc(100vw - 40px), 1152px";

export function PanoramaGallery({ photo, onOpen }: { photo: Photo; onOpen: () => void }) {
  const railRef = useRef<HTMLDivElement>(null);
  const [navigation, setNavigation] = useState({ left: false, right: false });
  const aspectRatio = photo.width > 1 && photo.height > 1 ? photo.width / photo.height : 1.5;
  const src = sizedImageUrl(photo.src, 1600);
  const srcSet = imageSrcSet(photo.src, imageWidths);

  useEffect(() => {
    const rail = railRef.current;
    const gallery = rail?.parentElement;
    if (!rail || !gallery) return;

    const updateNavigation = () => {
      const { clientWidth, scrollLeft, scrollWidth } = rail;
      const left = scrollLeft > 1;
      const right = scrollLeft < scrollWidth - clientWidth - 1;
      setNavigation(previous => previous.left === left && previous.right === right ? previous : { left, right });
      if (scrollWidth) {
        gallery.style.setProperty("--panorama-start", `${Math.max(0, scrollLeft) / scrollWidth * 100}%`);
        gallery.style.setProperty("--panorama-span", `${clientWidth / scrollWidth * 100}%`);
      }
    };

    const observer = new ResizeObserver(updateNavigation);
    observer.observe(rail);
    rail.addEventListener("scroll", updateNavigation, { passive: true });
    updateNavigation();
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", updateNavigation);
    };
  }, []);

  function scrollPanel(direction: -1 | 1) {
    const rail = railRef.current;
    const first = rail?.children[0];
    const second = rail?.children[1];
    if (!rail || !first || !second) return;
    const panelStride = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    rail.scrollBy({ left: panelStride * direction, behavior: reducedMotion ? "instant" : "smooth" });
  }

  return (
    <div className="panorama-gallery" style={{ "--panorama-aspect": aspectRatio } as CSSProperties}>
      <div className="panorama-gallery__toolbar">
        <button type="button" className="panorama-gallery__control" onClick={onOpen}>
          View full photo <span aria-hidden="true">↗</span>
        </button>
      </div>
      <div className="panorama-gallery__rail" ref={railRef} role="group" aria-label={photo.altText || photo.title}>
        {Array.from({ length: panelCount }, (_, index) => (
          <button
            key={index}
            type="button"
            className="panorama-gallery__panel"
            aria-label={`View full photo, panel ${index + 1} of ${panelCount}`}
            onClick={onOpen}
          >
            <img
              src={src}
              srcSet={srcSet}
              sizes={imageSizes}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              style={{ left: `${-100 * index}%` }}
            />
          </button>
        ))}
      </div>
      {(navigation.left || navigation.right) && (
        <div className="panorama-gallery__navigation" role="group" aria-label="Panorama navigation">
          <span className="panorama-gallery__position" aria-hidden="true" />
          <button type="button" className="panorama-gallery__control" aria-label="Scroll left"
            aria-disabled={!navigation.left} onClick={() => { if (navigation.left) scrollPanel(-1); }}>←</button>
          <button type="button" className="panorama-gallery__control" aria-label="Scroll right"
            aria-disabled={!navigation.right} onClick={() => { if (navigation.right) scrollPanel(1); }}>→</button>
        </div>
      )}
    </div>
  );
}
