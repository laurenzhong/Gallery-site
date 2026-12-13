import { ArrowUpRight } from "lucide-react";
import { exhibitionHref } from "../data/exhibitions";
import type { ExhibitionProgram, LightClockSettings } from "../lib/galleryFeatures";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { revealOnScroll } from "../lib/revealOnScroll";
import "./previewShell.css";
import "./exhibitions.css";

export default function Exhibitions({ program, clock }: { program: ExhibitionProgram; clock: LightClockSettings }) {
  const featured = program.editions[0];
  const shows = [
    ...(featured ? [{
      href: exhibitionHref(featured),
      cover: featured.cover,
      title: featured.title === "Before the Blue" ? <>Before <em>the Blue</em></> : featured.title,
      name: featured.name,
      caption: featured.caption || featured.introduction,
    }] : []),
    {
      href: "/light-clock",
      cover: clock.cover,
      title: clock.title === "Light Clock" ? <>Light <em>Clock</em></> : clock.title,
      name: clock.name,
      caption: clock.caption,
    },
  ];
  return (
    <section className="exhibitions-index" aria-labelledby="exhibitions-title" lang="en">
      <h1 id="exhibitions-title">{program.title}</h1>
      <div className="exhibitions-pair">
        {shows.map(({ href, cover, title, name, caption }, index) => {
          const image = cover;
          return (
            <a key={href} href={href} ref={revealOnScroll}>
              <div className="exhibitions-cover">
                {image && <img alt="" src={sizedImageUrl(image, 960)} srcSet={imageSrcSet(image, [480, 640, 960, 1400, 1920])}
                  sizes="(max-width: 760px) 92vw, 45vw" width={960} height={640} decoding="async"
                  fetchPriority={index === 0 ? "high" : "auto"} />}
              </div>
              <h2>
                <small aria-hidden="true">{String(index + 1).padStart(2, "0")}</small>
                <span>{title}</span>
                <ArrowUpRight aria-hidden="true" strokeWidth={1.25} />
              </h2>
              <p lang="zh-CN">{name}　·　{caption}</p>
            </a>
          );
        })}
      </div>
    </section>
  );
}
