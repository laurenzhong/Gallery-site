import { useMemo, type CSSProperties } from "react";
import type { ExhibitionProgram } from "../lib/galleryFeatures";
import { exhibitionHref, type ExhibitionEdition } from "../data/exhibitions";
import type { Photo } from "../data/photos";
import archive from "../data/yearArchive.json";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { ExhibitionCover } from "./ExhibitionCover";
import { revealDetailOnScroll } from "../lib/revealOnScroll";
import { useExhibitionSound } from "./ExhibitionSound";
import { useExhibitionProjection } from "./useExhibitionProjection";
import "./previewShell.css";
import "./exhibition.css";

const number = (n: number) => String(n).padStart(2, "0");
const widths = [480, 640, 960, 1400, 1920];

function arrange(edition: ExhibitionEdition, photos?: Photo[]) {
  const available: Photo[] = photos ?? archive;
  // When the live catalogue is ready it owns both membership and photo URLs.
  const selection: Photo[] = [];
  const chapters = edition.chapters.map(({ title, frames }) => {
    const start = selection.length;
    const entries = frames.flatMap(prefix => {
      const photo = available.find(item => item.hash?.startsWith(prefix));
      if (!photo) return [];
      return [{ photo, index: selection.push(photo) }];
    });
    // Pair a portrait with its neighbour, or close a chapter with a diptych.
    const spreads = [];
    for (let i = 0; i < entries.length;) {
      const { photo } = entries[i];
      const pair = photo.height > photo.width || entries.length - i === 2;
      const spread = entries.slice(i, i + (pair ? 2 : 1));
      spreads.push(spread);
      i += spread.length;
    }
    return { title, first: start + 1, last: selection.length, spreads };
  });
  return { chapters: chapters.filter(part => part.spreads.length), selection };
}

type ExhibitionProps = {
  edition: ExhibitionEdition;
  program: ExhibitionProgram;
  photos?: Photo[];
  lightboxOpen: boolean;
  onOpen: (photo: Photo, selection: Photo[]) => void;
};

export default function Exhibition({ edition, program, photos, lightboxOpen, onOpen }: ExhibitionProps) {
  const { chapters, selection } = useMemo(() => arrange(edition, photos), [edition, photos]);
  const total = selection.length;
  const cover = edition.cover;
  const exhibitions = program.editions;
  const volume = exhibitions.indexOf(edition) + 1;
  const next = exhibitions[volume % exhibitions.length];
  const { controls, mini } = useExhibitionSound(edition.sound);
  const { viewRef, current, immersive, jump, toggleImmersive } = useExhibitionProjection(selection, lightboxOpen);

  if (!total) return <div className="qt-exhibit"><p>本场展览暂无可展示的照片。</p><a href="/exhibitions">← {program.title}</a></div>;

  return (
    <div ref={viewRef} className={`qt-exhibit qt-motion${immersive ? " qt-screening" : ""}`} data-edition={edition.id} lang="zh-CN">
      <nav className="volumes" aria-label="选择展览">
        <small>
          <a href="/exhibitions" aria-label="返回全部展览"><span lang="en">← {program.title}</span><span>展览</span></a>
        </small>
        {exhibitions.map(item => (
          <a key={item.id} href={exhibitionHref(item)} aria-current={item === edition ? "page" : undefined}>{item.name}</a>
        ))}
      </nav>
      <section className="qt-opening" aria-labelledby="qt-film-title">
        <div className="qt-cinema" aria-hidden="true">
          <ExhibitionCover key={cover} cover={cover}
            sizes={edition.id === "quiet" || edition.id === "harbour" ? "(max-width: 740px) 92vw, 60vw" : "max(100vw, 125svh)"}
            width={6048} height={4032} fetchPriority="high" />
        </div>
        <div className="qt-opening-copy">
          <small>EXHIBITION　 /　 VOL. {number(volume)}　 /　 {number(total)} 帧</small>
          <h1 id="qt-film-title" lang="en">{edition.title === "Before the Blue" ? <>Before <em>the Blue</em></> : edition.title}</h1>
          <p>{edition.name}　·　{edition.introduction}</p>
          <div className="qt-start">
            <button className="qt-enter" type="button" onClick={() => jump(1)}>进入展览　↓</button>
            {controls}
          </div>
        </div>
      </section>
      <div className="qt-reader">
        <div className="wall">
          {chapters.map(({ title, first, last, spreads }, part) => (
            <section className="qt-act" key={first} aria-label={title}>
              <div className="qt-act-title" ref={revealDetailOnScroll}>
                <small>CH. {number(part + 1)}</small>
                <h2>{title}</h2>
                <small>{number(first)} — {number(last)}</small>
              </div>
              {spreads.map(spread => (
                <div key={spread[0].index} className={`qt-spread ${spread.length === 2 ? "qt-duo" : "qt-solo"}`}>
                  {spread.map(({ photo, index }) => (
                    <figure key={index} className={photo.height > photo.width ? "is-upright" : "is-wide"}
                      style={{ "--ratio": `${photo.width}/${photo.height}`, "--size": `${photo.width / photo.height * 75}svh` } as CSSProperties}
                      aria-current={current === index ? "true" : undefined}>
                      <button type="button" aria-label={`放大查看 ${photo.title}`} onClick={() => onOpen(photo, selection)}>
                        <img src={sizedImageUrl(photo.src, 1400)} srcSet={imageSrcSet(photo.src, widths)}
                          sizes={spread.length === 2 ? "(max-width: 740px) 92vw, 55vw" : "min(92vw, 112svh)"}
                          width={photo.width} height={photo.height} loading="lazy" decoding="async" alt={photo.altText || photo.title} />
                      </button>
                      <figcaption>
                        <span><small>{number(index)}</small>{photo.title}</span>
                        <small>{photo.capturedAt?.slice(0, 16).replace("T", "　") || "未标日期"}</small>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              ))}
            </section>
          ))}
        </div>
        <nav className="qt-end" aria-label="继续浏览">
          <small>END　 /　 {number(total)} 帧</small>
          <a href="/exhibitions">← 全部展览</a>
          {next !== edition && <a href={exhibitionHref(next)}>下一展　{next.name}　→</a>}
        </nav>
        <div className="qt-meter" role="group" aria-label="观展控制" hidden={lightboxOpen}>
          <progress aria-label="观展进度" max="1" />
          <button type="button" aria-label="上一帧" disabled={!current} onClick={() => jump(current - 1)}>←</button>
          <output>{number(current)} / {number(total)}</output>
          <button type="button" aria-label="下一帧" disabled={current === total} onClick={() => jump(current + 1)}>→</button>
          <button type="button" className="qt-immersive" aria-pressed={immersive} onClick={toggleImmersive}>
            {immersive ? "退出沉浸" : "沉浸模式"}
          </button>
          {mini}
        </div>
      </div>
    </div>
  );
}
