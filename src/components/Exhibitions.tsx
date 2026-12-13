import { ArrowUpRight } from "lucide-react";
import { exhibitionHref, featuredExhibition } from "../data/exhibitions";
import { galleryAssetBase, imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { revealOnScroll } from "../lib/revealOnScroll";
import "./previewShell.css";
import "./exhibitions.css";

const shows = [
  {
    href: exhibitionHref(featuredExhibition),
    cover: featuredExhibition.cover,
    title: <>Before <em>the Blue</em></>,
    name: featuredExhibition.name,
    caption: "薄雾散去，码头亮起灯火。",
  },
  {
    href: "/light-clock",
    cover: galleryAssetBase + "5b62d1480b3154d0f9a14120733c84c106a2faea-5970x3980.jpg",
    title: <>Light <em>Clock</em></>,
    name: "光影时钟",
    caption: "一分钟，从晨曦到入夜。",
  },
];

export default function Exhibitions() {
  return (
    <section className="exhibitions-index" aria-labelledby="exhibitions-title" lang="en">
      <h1 id="exhibitions-title">Exhibitions</h1>
      <div className="exhibitions-pair">
        {shows.map(({ href, cover, title, name, caption }, index) => {
          const image = cover;
          return (
            <a key={href} href={href} ref={revealOnScroll}>
              <div className="exhibitions-cover">
                <img alt="" src={sizedImageUrl(image, 960)} srcSet={imageSrcSet(image, [480, 640, 960, 1400, 1920])}
                  sizes="(max-width: 760px) 92vw, 45vw" width={960} height={640} decoding="async"
                  fetchPriority={index === 0 ? "high" : "auto"} />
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
