import { useContext, useEffect, useRef } from "react";
import { exhibitionHref } from "../data/exhibitions";
import { ExhibitionContext } from "../lib/useGalleryFeatures";
import { publishedAssetName } from "../lib/imageUrl";
import { ExhibitionCover } from "./ExhibitionCover";
import { revealDetailOnScroll } from "../lib/revealOnScroll";

import "./featuredExhibition.css";

export function FeaturedExhibition() {
  const entry = useRef<HTMLAnchorElement>(null);
  const program = useContext(ExhibitionContext);
  const featuredExhibition = program.editions[0];

  useEffect(() => {
    // Homepage collections can mount after the browser resolves the fragment.
    if (location.hash === "#exhibitions" && !window.scrollY) {
      entry.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [featuredExhibition, program.showOnHome]);

  if (!program.showOnHome || !featuredExhibition) return null;
  const { name, chapters, title, cover } = featuredExhibition;
  return (
    <div className="featured-exhibition-wrap">
      <a ref={entry} className="featured-exhibition" id="exhibitions" data-print={publishedAssetName(cover)} href={exhibitionHref(featuredExhibition)}>
        <ExhibitionCover key={cover} cover={cover} sizes="(max-width: 640px) max(100vw, 85svh), 100vw"
          width={6048} height={4032} loading="lazy" decoding="async" />
        <div ref={revealDetailOnScroll}>
          <small>{program.title}　 /　 Vol. 01</small>
          <h2>{title === "Before the Blue" ? <>Before <em>the Blue</em></> : title}</h2>
          <span>{name}　·　{chapters.reduce((count, chapter) => count + chapter.frames.length, 0)} 帧</span>
        </div>
        <span className="featured-exhibition-link">进入展览 <span aria-hidden="true">↗</span></span>
      </a>
      <a className="featured-exhibition-index" href="/exhibitions">
        {program.title === "Exhibitions" ? "All exhibitions" : program.title} <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}
