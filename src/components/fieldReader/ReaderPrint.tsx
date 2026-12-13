import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Photo } from "../../data/photos";
import { coverPrints, imageSrcSet, sizedImageUrl } from "../../lib/imageUrl";
import { revealOnScroll } from "../../lib/revealOnScroll";

type PrintProps = { photo: Photo; trail: boolean; priority: boolean; onOpen: () => void };

export function ReaderPrint({ photo, trail, priority, onOpen }: PrintProps) {
  const button = useRef<HTMLButtonElement>(null);
  const [entered, setEntered] = useState(false);
  const [upgrade, setUpgrade] = useState(false);
  const [ready, setReady] = useState(false);
  const visible = priority || entered || !window.IntersectionObserver;
  const ratio = photo.width / photo.height;
  const title = photo.title || photo.filename;
  const sizes = `(max-height: 475px) and (max-width: 980px) min(52vw, ${(62 * ratio).toFixed(2)}svh), (max-width: 800px) min(92vw, ${((trail ? 68 : 52) * ratio).toFixed(2)}svh), min(${trail ? "50.46vw, 812px" : "43vw, 670px"}, ${(62 * ratio).toFixed(2)}svh)`;

  useEffect(() => revealOnScroll(button.current), []);
  useEffect(() => {
    if (entered || !window.IntersectionObserver) return;
    const node = button.current!;
    // Native lazy loading reaches several chapters beyond a bookmarked stop.
    // Exclude the part hidden behind the sticky map on a narrow screen.
    const sidebar = node.closest(".fn-spread")!.querySelector<HTMLElement>(".fn-side")!;
    let observer: IntersectionObserver;
    function observe() {
      observer?.disconnect();
      const stacked = getComputedStyle(sidebar.parentElement!).display === "block";
      const inset = stacked ? sidebar.offsetHeight : 0;
      observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) setEntered(true);
      }, { rootMargin: `-${inset}px 0px 0px` });
      observer.observe(node);
    }
    const resize = new ResizeObserver(observe);
    resize.observe(sidebar);
    observe();
    return () => { observer.disconnect(); resize.disconnect(); };
  }, [entered]);

  useEffect(() => {
    if (!visible || upgrade) return;
    // A stalled preview must not block the full image.
    const timer = window.setTimeout(() => setUpgrade(true), 1500);
    return () => window.clearTimeout(timer);
  }, [visible, upgrade]);

  const formats = upgrade ? coverPrints(photo.src) : undefined;
  return <button type="button" className="fn-print" ref={button} aria-haspopup="dialog"
    aria-label={`放大照片 ${title}`} style={{ "--print-ratio": ratio } as CSSProperties} onClick={onOpen}>
    {visible && <img className="fn-preview" src={sizedImageUrl(photo.src, 320)} width={photo.width} height={photo.height}
      alt="" fetchPriority={priority ? "high" : "auto"} decoding="async"
      onLoad={() => setUpgrade(true)} onError={event => { event.currentTarget.hidden = true; setUpgrade(true); }} />}
    {upgrade && <picture>
      {formats?.avif && <source type="image/avif" data-print-avif="" srcSet={formats.avif} sizes={sizes} />}
      <img className="fn-photo" data-ready={ready} alt={photo.altText || title} width={photo.width} height={photo.height}
        src={sizedImageUrl(photo.src, 960)} sizes={sizes} decoding="async"
        srcSet={formats?.fallback ?? imageSrcSet(photo.src, [320, 480, 640, 960, 1400, 1920])}
        onLoad={event => {
          const image = event.currentTarget;
          void image.decode().then(() => setReady(true), () => {
            if (image.complete && image.naturalWidth) setReady(true);
          });
        }} onError={() => setReady(false)} />
    </picture>}
  </button>;
}
