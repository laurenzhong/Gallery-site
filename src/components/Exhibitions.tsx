import { exhibitionHref, type ExhibitionEdition } from "../data/exhibitions";
import type { ExhibitionProgram } from "../lib/galleryFeatures";
import "./exhibitions.css";

type Props = { program: ExhibitionProgram; edition?: ExhibitionEdition };

export function ExhibitionNavigation({ program, edition }: Props) {
  if (!program.editions.length) return null;
  return (
    <nav className="volumes" aria-label="选择展览">
      <small lang="en">{program.title}</small>
      {program.editions.map(item => item === edition
        ? <span key={item.id} aria-current="page">{item.name}</span>
        : <a key={item.id} href={exhibitionHref(item)}>{item.name}</a>)}
    </nav>
  );
}

export function UnavailableExhibition({ program, edition }: Props) {
  return (
    <div className="qt-exhibit" lang="zh-CN">
      <ExhibitionNavigation program={program} edition={edition} />
      <section className="qt-unavailable">
        <h1 lang="en">{edition?.title ?? program.title}</h1>
        <p>{edition ? "本场展览暂无可展示的照片。" : program.editions.length ? "这场展览已下线，请从上方选择其他展览。" : "暂无展览。"}</p>
      </section>
    </div>
  );
}
