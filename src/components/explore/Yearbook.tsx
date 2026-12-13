import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { YearbookSettings } from "../../lib/galleryFeatures";
import { revealDetailOnScroll, revealOnScroll } from "../../lib/revealOnScroll";
import { large, thumb, when, type Frame, type OpenFrame } from "./catalog";
import { describeYear, pad } from "./yearbookModel";
import "./yearbook.css";

type Summary = ReturnType<typeof describeYear>;
type Page = Summary["pages"][number];
type ShowPhoto = (frame: Frame) => void;

function Counter({ value }: { value: string }) {
  return (
    <span className="annual-counter" role="img" aria-label={value}>
      {Array.from(value, (digit, index) => {
        if (!/\d/.test(digit)) return digit;
        const ticks = Array.from({ length: 5 }, (_, i) => (+digit + i + 5) % 10).join("\n");
        return (
          <span className="annual-slot" key={index}>
            <span ref={revealDetailOnScroll} data-ticks={ticks} style={{ animationDelay: `${index * 65}ms` }}>{digit}</span>
          </span>
        );
      })}
    </span>
  );
}

function AnnualStats({ summary, year, settings }: { summary: Summary; year: string; settings: YearbookSettings }) {
  const { pages, tones, located, places, named, coloured } = summary;
  const [activeTone, setActiveTone] = useState<string>();
  function toneLink(tone: Summary["tones"][number]) {
    return {
      href: `/archive?year=${year}&view=colour&tone=${encodeURIComponent(tone.hex)}`,
      "aria-label": `${tone.name} · ${tone.count} 张，查看 ${year} 年相近色彩的照片`,
      "data-active": activeTone === tone.name || undefined,
      onPointerEnter: () => setActiveTone(tone.name),
      onPointerLeave: () => setActiveTone(undefined),
      onFocus: () => setActiveTone(tone.name),
      onBlur: () => setActiveTone(undefined),
    };
  }
  if (!settings.showPlaces && !settings.showPalette) return null;
  return (
    <div className="annual-stats">
      {settings.showPlaces && <section ref={revealOnScroll}>
        <small>PLACES　/　{pages.reduce((n, page) => n + page.count, 0)} 张</small>
        <h3>拍摄地点</h3>
        <p>有公开定位的照片共 {located} 张。</p>
        <ul>{[...places].map(([place, count]) => <li key={place} ref={revealOnScroll}>{place}<span>{count} 张</span></li>)}</ul>
        <p>以上按明确的归档地名统计，共 {named} 张。定位和地名分开统计。</p>
      </section>}
      {settings.showPalette && <section ref={revealOnScroll}>
        <small>PALETTE　/　{coloured} 张</small>
        <h3>这一年的颜色</h3>
        <div className="annual-band" ref={revealOnScroll}>
          {tones.map(t => (
            <a key={t.name} {...toneLink(t)} style={{ flex: t.count, backgroundColor: t.hex }} />
          ))}
        </div>
        <div className="annual-tones">
          {tones.map(t => (
            <a key={t.name} {...toneLink(t)}>
              <i style={{ backgroundColor: t.hex }} />{t.name} · {t.count}
            </a>
          ))}
        </div>
      </section>}
    </div>
  );
}

function Plate({ frame, main, show }: { frame: Frame; main?: boolean; show: ShowPhoto }) {
  const preview = thumb(frame);
  const print = main ? large(frame) : undefined;
  return (
    <button type="button" className="annual-print" data-photo={frame.hash} aria-label={`查看大图 ${frame.title}`} onClick={() => show(frame)}>
      <picture>
        {print?.avif && <source type="image/avif" srcSet={print.avif} data-print-avif="" />}
        <img src={print?.fallback ?? preview}
          alt={frame.title} draggable={false} fetchPriority={main ? "high" : "auto"}
          style={main ? { backgroundImage: `url("${preview}")` } : undefined}
          onError={event => {
            const image = event.currentTarget;
            if (image.getAttribute("src") === preview) return;
            image.parentElement?.querySelector("source")?.removeAttribute("srcset");
            image.removeAttribute("srcset");
            image.src = preview;
          }} />
      </picture>
      <span>{frame.title} <small>{when(frame)}</small></span>
    </button>
  );
}

function Leaf({ page, show }: { page: Page; show: ShowPhoto }) {
  return (
    <>
      <div className="annual-left">
        <div>
          <small>QUEENSTOWN　/　{page.main.at.slice(0, 4)}</small>
          <h3>{page.month} <em>月</em></h3>
          <a className="annual-month-link" href={`/archive?year=${page.main.at.slice(0, 4)}&month=${page.main.at.slice(0, 7)}`}>本月 {page.count} 张 ↗</a>
        </div>
        {page.other && <Plate frame={page.other} show={show} />}
      </div>
      <div className="annual-right"><Plate frame={page.main} main show={show} /></div>
    </>
  );
}

type BookProps = { title: string; pages: Page[]; show: ShowPhoto; viewerOpen: boolean; onRead: () => void };

function PhotoBook({ title, pages, show, viewerOpen, onRead }: BookProps) {
  const [month, setMonth] = useState(() => new URLSearchParams(location.search).get("month"));
  const index = Math.max(0, pages.findIndex(page => page.main.at.slice(0, 7) === month));
  const [previous, setPrevious] = useState<number | null>(null);
  // Keep the page behind the fixed reader in place so it won't reveal unseen sections.
  const [readingHeight, setReadingHeight] = useState(0);
  const reading = readingHeight > 0;
  const book = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const spread = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ id: number; x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const restorePhotoFocus = useRef(false);

  // Keep the original sheet until the rotation ends. A new turn or breakpoint
  // change discards the previous animation, including its pending cleanup.
  useLayoutEffect(() => {
    if (restorePhotoFocus.current) {
      spread.current?.querySelector<HTMLButtonElement>(".annual-right button")?.focus({ preventScroll: true });
      restorePhotoFocus.current = false;
    }
    if (previous === null) return;
    const narrow = window.matchMedia("(max-width: 760px)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const finish = () => setPrevious(null);
    const timer = window.setTimeout(finish, narrow.matches ? 530 : 680);
    reduced.addEventListener("change", finish);
    narrow.addEventListener("change", finish);
    return () => {
      window.clearTimeout(timer);
      reduced.removeEventListener("change", finish);
      narrow.removeEventListener("change", finish);
    };
  }, [index, previous]);

  useLayoutEffect(() => {
    if (!reading || !book.current) return;
    const hidden: HTMLElement[] = [];
    for (let node = book.current; node.parentElement && node !== document.body; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (!(sibling instanceof HTMLElement) || sibling === node || sibling.inert || sibling.matches("dialog,[role=dialog]")) continue;
        sibling.inert = true;
        hidden.push(sibling);
      }
    }
    toggle.current?.focus({ preventScroll: true });
    return () => {
      for (const sibling of hidden) sibling.inert = false;
    };
  }, [reading]);

  useEffect(() => {
    if (!reading || viewerOpen) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.fullscreenElement || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setReadingHeight(0);
      toggle.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", exit);
    return () => document.removeEventListener("keydown", exit);
  }, [reading, viewerOpen]);

  function turn(to: number) {
    const next = Math.min(pages.length - 1, Math.max(0, to));
    if (next === index) return;
    onRead();
    restorePhotoFocus.current = Boolean(spread.current?.contains(document.activeElement));
    setPrevious(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? null : index);
    setMonth(pages[next].main.at.slice(0, 7));
    const url = new URL(location.href);
    url.searchParams.set("year", pages[next].main.at.slice(0, 4));
    url.searchParams.set("month", pages[next].main.at.slice(0, 7));
    history.replaceState(history.state, "", url);
  }
  const label = reading ? "退出阅读" : "沉浸阅读";
  const direction = previous === null ? "" : index > previous ? "annual-forward" : "annual-back";
  const reader = (
    <section className={`annual-book${reading ? " annual-reading" : ""}`} aria-labelledby="annual-title" tabIndex={0}
      ref={book} onKeyDown={event => {
        if (viewerOpen || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        const keys: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: pages.length - 1 };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        const target = Math.min(pages.length - 1, Math.max(0, keys[event.key]));
        turn(target);
        if (event.target instanceof Element && event.target.closest(".annual-months")) {
          book.current?.querySelectorAll<HTMLButtonElement>(".annual-months button")[target]?.focus({ preventScroll: true });
        }
      }}>
      <div className="annual-toolbar">
        <div className="annual-nav">
          <h2 id="annual-title">{title}</h2>
          <div>
            <button type="button" aria-label="上一页" aria-disabled={!index} onClick={() => turn(index - 1)}>←</button>
            <output aria-live="polite" aria-atomic="true">{pad(index + 1)} / {pad(pages.length)}</output>
            <button type="button" aria-label="下一页" aria-disabled={index === pages.length - 1} onClick={() => turn(index + 1)}>→</button>
          </div>
        </div>
        <button ref={toggle} type="button" className="annual-toggle" title={label} aria-label={label} aria-pressed={reading}
          onClick={() => {
            onRead();
            setReadingHeight(reading ? 0 : book.current!.getBoundingClientRect().height);
          }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6" />
            <path d="M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6" />
          </svg>
          <span>{label}</span>
        </button>
      </div>
      <div className={`annual-spread ${direction}`} ref={spread}
        onPointerDown={event => {
          swiped.current = false;
          gesture.current = event.isPrimary && event.pointerType !== "mouse"
            ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
        }}
        onPointerCancel={() => { gesture.current = null; }}
        onPointerUp={event => {
          const start = gesture.current;
          if (!start || start.id !== event.pointerId) return;
          gesture.current = null;
          const x = event.clientX - start.x, y = event.clientY - start.y;
          if (Math.abs(x) < Math.max(Math.min(65, event.currentTarget.clientWidth * 0.16), Math.abs(y) * 1.35)) return;
          swiped.current = true;
          turn(index + (x > 0 ? -1 : 1));
        }}
        onClickCapture={event => {
          if (swiped.current && event.detail) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}>
        <Leaf key={index} page={pages[index]} show={show} />
        {previous !== null && pages[previous] && (
          <div key={`old-${previous}`} className="annual-retired" aria-hidden="true" inert>
            <Leaf page={pages[previous]} show={show} />
          </div>
        )}
      </div>
      <div className="annual-months" role="group" aria-label="跳至月份">
        {pages.map(({ month }, i) => (
          <button key={month} type="button" aria-current={index === i ? "page" : undefined} onClick={() => turn(i)}>{month} 月</button>
        ))}
      </div>
    </section>
  );
  return <>{reader}{reading && <div aria-hidden="true" style={{ height: readingHeight }} />}</>;
}

export default function Yearbook({ dated, settings, onOpen, viewerOpen }: {
  dated: Frame[]; settings: YearbookSettings; onOpen: OpenFrame; viewerOpen: boolean;
}) {
  const years = useMemo(() => [...new Set(dated.map(p => p.at.slice(0, 4)))], [dated]);
  const [requested, setRequested] = useState(() => {
    const query = new URLSearchParams(location.search);
    return query.get("year") || query.get("month")?.slice(0, 4);
  });
  // A new default can update the preview until the visitor starts reading.
  const year = years.find(y => y === (requested ?? settings.defaultYear?.toString())) ?? years[0];
  const summary = useMemo(() => describeYear(dated.filter(p => p.at.startsWith(year)), settings.months),
    [dated, year, settings.months]);
  // Navigate only the prints actually in the book, from left to right.
  const selection = summary.pages.flatMap(page => page.other ? [page.other, page.main] : [page.main]);
  return (
    <div className="annual-view">
      <header className="annual-heading">
        <div>
          <a href={`/archive?year=${year}`} lang="en">← Photo archive</a>
          <h1 lang="en">{year} <em>{settings.title}</em></h1>
        </div>
        <nav aria-label="选择年份" className="tools">
          {years.map(y => <a key={y} href={`/yearbook?year=${y}`} aria-current={y === year ? "page" : undefined}>{y}</a>)}
        </nav>
      </header>
      <section className="qt-annual" aria-label={`${year} ${settings.bookTitle}与统计`}>
        <PhotoBook key={year} title={settings.bookTitle} pages={summary.pages} viewerOpen={viewerOpen}
          onRead={() => setRequested(year)} show={frame => {
            setRequested(year);
            onOpen(frame, selection);
          }} />
        <div className="stats">
          {summary.totals.map(([value, label]) => <div key={label}><Counter value={value} /><small>{label}</small></div>)}
        </div>
        <AnnualStats summary={summary} year={year} settings={settings} />
      </section>
    </div>
  );
}
