import { type CSSProperties, useContext, useEffect, useRef, useState } from "react";
import { exhibitionHref } from "../data/exhibitions";
import type { ExhibitionProgram } from "../lib/galleryFeatures";
import { ExhibitionContext } from "../lib/useGalleryFeatures";
import { imageSrcSet, publishedAssetName, sizedImageUrl } from "../lib/imageUrl";
import { revealDetailOnScroll } from "../lib/revealOnScroll";
import { GalleryThumbnail, GalleryThumbnailsPaused } from "./GalleryThumbnail";
import { ExhibitionCover } from "./ExhibitionCover";
import "./featuredExhibition.css";

const INTERVAL = 5000;
const volume = (index: number) => "Vol. " + String(index + 1).padStart(2, "0");

function heading(title: string) {
  const split = title.indexOf(" ");
  return split > 0 ? <>{title.slice(0, split)} <em>{title.slice(split + 1)}</em></> : title;
}

export function FeaturedExhibition() {
  const program = useContext(ExhibitionContext);
  if (!program.showOnHome || !program.editions.length) return null;
  // A new programme must never retain a removed cover, even during a dissolve.
  const key = program.editions.map(item => item.id + ":" + item.cover).join("|");
  return <ExhibitionCarousel key={key} {...program} />;
}

type Slide = {
  index: number;
  previous?: number;
  status: "loading" | "ready" | "failed" | "stopped";
  next?: "loading" | "ready" | "due";
};

function advance(slide: Slide, count: number): Slide {
  return { index: (slide.index + 1) % count, previous: slide.index, status: "ready" };
}

function ExhibitionCarousel({ title, editions }: ExhibitionProgram) {
  const entry = useRef<HTMLAnchorElement>(null);
  const [slide, setSlide] = useState<Slide>({ index: 0, status: "loading" });
  const [visible, setVisible] = useState(false);
  const galleryPaused = useContext(GalleryThumbnailsPaused);
  const count = editions.length;
  const current = editions[slide.index];
  const playing = count > 1 && visible && !galleryPaused && slide.status === "ready";
  const pending = playing && slide.next ? (slide.index + 1) % count : undefined;

  useEffect(() => {
    const element = entry.current;
    if (!element) return;
    if (location.hash === "#exhibitions" && !window.scrollY) {
      element.scrollIntoView({ block: "center", behavior: "instant" });
    }
    if (count < 2) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let inView = false;
    const update = () => setVisible(inView && !document.hidden && !motion.matches);
    const observer = new IntersectionObserver(([item]) => {
      inView = item.intersectionRatio >= 0.35;
      update();
    }, { threshold: 0.35 });
    observer.observe(element);
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      motion.removeEventListener("change", update);
    };
  }, [count]);

  useEffect(() => {
    if (!playing) {
      setSlide(s => s.next ? { ...s, next: undefined } : s);
      return;
    }
    // Once the transition has settled, preload just the next cover. Keep the
    // current picture, heading and link together until that image is ready.
    const prepare = window.setTimeout(() => setSlide(s => ({ ...s, next: "loading" })), 1000);
    const timer = window.setTimeout(() => {
      setSlide(s => s.next === "ready" ? advance(s, count) : { ...s, next: "due" });
    }, INTERVAL);
    return () => {
      window.clearTimeout(prepare);
      window.clearTimeout(timer);
    };
  }, [playing, slide.index, count]);

  useEffect(() => {
    if (slide.previous === undefined) return;
    const timer = window.setTimeout(() => setSlide(s => ({ ...s, previous: undefined })), 720);
    return () => window.clearTimeout(timer);
  }, [slide.previous]);

  function settle(index: number, failed: boolean) {
    if (index === slide.index) {
      setSlide(s => ({ ...s, status: failed ? "failed" : "ready" }));
    } else if (index === pending) {
      if (failed) {
        setSlide(s => ({ ...s, status: "stopped", next: undefined }));
        return;
      }
      setSlide(s => s.next === "due" ? advance(s, count) : { ...s, next: "ready" });
    }
  }

  const layers = [slide.index];
  if (slide.previous !== undefined) layers.unshift(slide.previous);
  if (pending !== undefined) layers.push(pending);

  return (
    <section className="featured-exhibition-wrap" aria-label={title} data-carousel={count > 1 || undefined}>
      <a ref={entry} className="featured-exhibition" id="exhibitions" data-print={publishedAssetName(current.cover)}
        data-edition={current.id} href={exhibitionHref(current)}>
        {layers.map(index => (
          <ExhibitionCover key={editions[index].id} cover={editions[index].cover}
            className={index === pending ? "is-waiting" : index === slide.index && slide.status === "failed" ? "is-failed" :
              index === slide.index && slide.previous !== undefined ? "is-arriving" : undefined}
            data-edition={editions[index].id}
            onLoad={() => settle(index, false)} onError={() => settle(index, true)}
            sizes="(max-width: 640px) max(100vw, 85svh), 100vw"
            width={6048} height={4032} loading="lazy" decoding="async" />
        ))}
        <div ref={revealDetailOnScroll}>
          <small>{title}　 /　 {volume(slide.index)}</small>
          <h2 lang="en">{heading(current.title)}</h2>
          <span>{current.name}　·　{current.chapters.reduce((count, chapter) => count + chapter.frames.length, 0)} 帧</span>
        </div>
        <span className="featured-exhibition-link">进入展览 <span aria-hidden="true">↗</span></span>
      </a>
      {count > 1 && <ol className="exhibition-strip" aria-label="展览顺序"
        data-playing={playing || undefined} style={{ "--interval": INTERVAL + "ms" } as CSSProperties}>
        {editions.map((item, index) => (
          <li key={item.id} aria-current={index === slide.index ? "true" : undefined}>
            <GalleryThumbnail homepageSlot={`exhibition:thumb:${index}`} railThumbnail
              src={sizedImageUrl(item.cover, 160, 78)} srcSet={imageSrcSet(item.cover, [160, 320], 78)}
              sizes="(max-width: 840px) 16vw, 86px" alt="" loading="lazy" decoding="async" draggable={false} />
            <span><small>{volume(index)}</small>{item.name}</span>
          </li>
        ))}
      </ol>}
    </section>
  );
}
