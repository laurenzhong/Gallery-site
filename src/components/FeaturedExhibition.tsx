import { useEffect, useRef } from "react";
import { exhibitionHref, featuredExhibition } from "../data/exhibitions";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { revealDetailOnScroll } from "../lib/revealOnScroll";

import "./featuredExhibition.css";

export function FeaturedExhibition() {
  const entry = useRef<HTMLAnchorElement>(null);
  const { name, chapters } = featuredExhibition;
  const cover = featuredExhibition.cover;

  useEffect(() => {
    // Homepage collections can mount after the browser resolves the fragment.
    if (location.hash === "#exhibitions" && !window.scrollY) {
      entry.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, []);

  return (
    <div className="featured-exhibition-wrap">
      <a ref={entry} className="featured-exhibition" id="exhibitions" href={exhibitionHref(featuredExhibition)}>
        <img src={sizedImageUrl(cover, 1400)} srcSet={imageSrcSet(cover, [640, 960, 1400, 1920])}
          sizes="(max-width: 640px) max(100vw, 85svh), 100vw" width="6048" height="4032" loading="lazy" decoding="async" alt="" />
        <div ref={revealDetailOnScroll}>
          <small>Exhibitions　 /　 Vol. 01</small>
          <h2>Before <em>the Blue</em></h2>
          <span>{name}　·　{chapters.reduce((count, chapter) => count + chapter.frames.length, 0)} 帧</span>
        </div>
        <span className="featured-exhibition-link">进入展览 <span aria-hidden="true">↗</span></span>
      </a>
      <a className="featured-exhibition-index" href="/exhibitions">
        All exhibitions <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}
