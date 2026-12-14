import { galleryDefaults, type ArchiveSettings, type LightClockSettings } from "../lib/galleryFeatures";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { type Photo } from "../data/photos";
import type { PhotoMeta, PhotoStory } from "../data/stories";
import { useCatalogPhotoDetail, type GalleryContent } from "../lib/galleryContent";
import { sizedImageUrl } from "../lib/imageUrl";
import { revealDetailOnScroll } from "../lib/revealOnScroll";
import { archiveImageSrcSet, collectArchive, gridSizes, layoutRows, photoRatio, singleSizes, type ArchivePhoto, type GridSize } from "../lib/yearArchive";
import { AdvancedPhotoLightbox } from "./AdvancedPhotoLightbox";
import { GalleryThumbnail, GalleryThumbnailsPaused, ScheduleVisiblePhotos } from "./GalleryThumbnail";
import { BackToTop } from "./BackToTop";
import ArchiveViews, { type ArchiveView } from "./explore/ArchiveViews";

export type ArchiveProps = {
  settings?: ArchiveSettings;
  clock?: Pick<LightClockSettings, "title" | "name" | "caption">;
  snapshot?: ArchivePhoto[];
  includeLocal: boolean;
  justifyRows: boolean;
  cmsPhotos?: Photo[];
  catalog?: GalleryContent;
  photoMeta: Record<string, PhotoMeta>;
  photoStories: Record<string, PhotoStory[]>;
  showBackToTop?: boolean;
  documentSelection?: { year: string | null; frame: string | null };
};

function ArchiveBackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => setVisible(window.scrollY > window.innerHeight);
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <span className="chronicle-top-slot">
      {visible && <BackToTop className="floating-top-btn chronicle-top-btn" iconOnly />}
    </span>
  );
}

function ArchiveMonth({ id, eager, children }: {
  id: string; eager: boolean; children: (loadImages: boolean) => ReactNode;
}) {
  const node = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || eager || !node.current) return;
    if (typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNear(true); observer.disconnect(); }
    }, { rootMargin: "800px 0px" });
    observer.observe(node.current);
    return () => observer.disconnect();
  }, [near, eager]);
  return <div ref={node} className="chronicle-month" id={id}>{children(eager || near)}</div>;
}

function ArchiveImage({ photo, eager, first, sizes, justified }: {
  photo: ArchivePhoto; eager: boolean; first: boolean; sizes: string; justified: boolean;
}) {
  const sources = useMemo(() => photo.previewSrc ? undefined : archiveImageSrcSet(photo.src, justified),
    [photo.src, photo.previewSrc, justified]);
  return <ScheduleVisiblePhotos value={!eager}><GalleryThumbnail src={photo.previewSrc ?? sizedImageUrl(photo.src, 640)} srcSet={sources}
    sizes={(eager ? "" : "auto, ") + sizes} width={photo.width} height={photo.height}
    loading={eager ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" alt="" /></ScheduleVisiblePhotos>;
}

function readSelection() {
  const params = new URLSearchParams(window.location.search);
  return { year: params.get("year"), frame: params.get("frame") };
}

export default function YearArchiveExperiment(props: ArchiveProps) {
  const { catalog, includeLocal, cmsPhotos, snapshot, documentSelection } = props;
  const archive = useMemo(() => catalog?.archive?.index ?? collectArchive(includeLocal, cmsPhotos, snapshot), [catalog, includeLocal, cmsPhotos, snapshot]);
  const [selection, setSelection] = useState(() => documentSelection ?? readSelection());
  useEffect(() => {
    const read = () => setSelection(readSelection());
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  const render = (view?: ArchiveView) => <ArchiveContent {...props} archive={archive} selection={selection}
    onChange={setSelection} view={view} />;
  if (!documentSelection && !includeLocal && location.pathname.replace(/\/$/, "") === "/archive") {
    return <ArchiveViews settings={props.settings ?? galleryDefaults.archiveSettings} archive={archive} selection={selection} onChange={() => setSelection(readSelection())}
      storyCoverIds={catalog?.storyCoverIds}>{render}</ArchiveViews>;
  }
  return render();
}

type Selection = ReturnType<typeof readSelection>;

function ArchiveContent({ includeLocal, justifyRows, catalog, photoMeta, photoStories, showBackToTop, documentSelection,
  settings = galleryDefaults.archiveSettings, clock = galleryDefaults.lightClockSettings,
  archive, selection, onChange, view }: ArchiveProps & {
    archive: ReturnType<typeof collectArchive>; selection: Selection; onChange: (next: Selection) => void; view?: ArchiveView;
  }) {
  const [openingPreview, setOpeningPreview] = useState<{ photoId: string; src: string }>();
  const [gridSize, setGridSize] = useState<GridSize>(catalog?.archive?.grid ?? { width: 0, gap: 0 });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDetailsElement>(null);
  const firstYearPhotosRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dismissPicker = (event: PointerEvent) => {
      const picker = pickerRef.current;
      if (picker?.open && !picker.contains(event.target as Node)) picker.open = false;
    };
    document.addEventListener("pointerdown", dismissPicker);
    return () => document.removeEventListener("pointerdown", dismissPicker);
  }, []);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar) return;

    const updateHeight = () => toolbar.parentElement?.style.setProperty("--chronicle-toolbar-height", `${toolbar.offsetHeight}px`);
    updateHeight();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateHeight);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (view?.loadingPrints) return;
    const fragment = window.location.hash;
    if (!fragment.startsWith("#month-")) return;

    const month = document.getElementById(fragment.slice(1));
    if (!month) return;

    const scrollFrame = window.requestAnimationFrame(() => {
      if (window.location.hash === fragment) month.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(scrollFrame);
  }, [includeLocal, selection.year, view?.loadingPrints]);

  function select(year: string | null, frame: string | null, replace = false) {
    const url = new URL(window.location.href);
    if (year !== selection.year) url.hash = "";
    if (year) url.searchParams.set("year", year);
    else url.searchParams.delete("year");
    if (frame) url.searchParams.set("frame", frame);
    else url.searchParams.delete("frame");
    if (url.href === window.location.href) return;
    const state = frame ? { archiveFrameOpened: replace ? window.history.state?.archiveFrameOpened : true } : {};
    window.history[replace ? "replaceState" : "pushState"](state, "", url);
    onChange({ year, frame });
  }

  const activeYear = archive.years.find((year) => year.label === selection.year);
  const visibleYears = view?.years ?? (activeYear ? [activeYear] : archive.years);
  const firstYearLabel = view?.prints ? undefined : visibleYears[0]?.label;
  const previousYear = useRef(firstYearLabel);

  // Keep the initial document and an already visible first year still.
  useLayoutEffect(() => {
    const changed = previousYear.current && previousYear.current !== firstYearLabel;
    previousYear.current = firstYearLabel;
    const year = firstYearPhotosRef.current?.parentElement;
    if (!changed || !year) return;
    year.setAttribute("data-year-change", "");
    return () => year.removeAttribute("data-year-change");
  }, [firstYearLabel]);

  useLayoutEffect(() => {
    const track = firstYearPhotosRef.current;
    if (!justifyRows || !track) return;

    const updateSize = () => {
      const width = track.getBoundingClientRect().width;
      const grid = track.querySelector(".chronicle-grid");
      const gap = grid ? Number.parseFloat(getComputedStyle(grid).columnGap) || 0 : 0;
      setGridSize((current) => current.width === width && current.gap === gap ? current : { width, gap });
    };

    updateSize();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateSize);
    observer.observe(track);
    return () => observer.disconnect();
  }, [justifyRows, firstYearLabel]);

  const frames = view?.frames ?? (activeYear ? [...activeYear.months.values()].flatMap((month) => month.photos) : archive.frames);
  const index = !documentSelection && selection.frame ? frames.findIndex((photo) => photo.hash === selection.frame) : -1;
  const active = frames[index];
  const { detail, retry } = useCatalogPhotoDetail(catalog, active?.id);
  const fragment = documentSelection ? "" : window.location.hash;
  const entryMonth = fragment.startsWith("#month-")
    ? visibleYears.map((year) => year.months.get(fragment.slice(7))).find(Boolean)
    : undefined;
  const firstVisibleFrame = entryMonth ? frames.indexOf(entryMonth.photos[0]) : 0;
  const eagerPhotos = documentSelection?.frame ? [] : frames.slice(firstVisibleFrame, firstVisibleFrame + 5);
  const dated = archive.years.filter((year) => year.label !== "Undated");
  const monthYears = activeYear ? dated.filter((year) => year === activeYear) : dated;
  const span = dated.length > 1 ? dated[dated.length - 1].label + " — " + dated[0].label : dated[0]?.label;

  const month = view?.month ?? "";
  const bookYear = month.slice(0, 4) || (activeYear && activeYear.label !== "Undated" ? activeYear.label : "");
  const bookHref = bookYear ? "/yearbook?year=" + bookYear + (month ? "&month=" + month : "") : "/yearbook";

  function closeMonthPicker() {
    const picker = pickerRef.current;
    if (!picker) return;
    picker.open = false;
    picker.querySelector("summary")?.focus({ preventScroll: true });
  }

  function open(photo: ArchivePhoto, button: HTMLButtonElement) {
    const image = button.querySelector("img");
    setOpeningPreview(image?.complete && image.naturalWidth ? { photoId: photo.id, src: image.currentSrc } : undefined);
    button.focus({ preventScroll: true });
    select(activeYear?.label ?? null, photo.hash);
  }

  function renderPhoto(photo: ArchivePhoto, sizes: string, loadImage: boolean) {
    const eager = eagerPhotos.includes(photo);
    if (documentSelection) {
      const params = new URLSearchParams();
      if (activeYear) params.set("year", activeYear.label);
      params.set("frame", photo.hash);
      return <a key={photo.hash} href={`?${params}`} className="chronicle-photo-link"
        style={{ "--photo-ratio": photoRatio(photo) } as CSSProperties} aria-label={`Open ${photo.title}`}>
        {eager && <img src={photo.previewSrc ?? sizedImageUrl(photo.src, 640)}
          srcSet={photo.previewSrc ? undefined : archiveImageSrcSet(photo.src)} sizes={"auto, " + sizes}
          width={photo.width} height={photo.height} loading="lazy" fetchPriority={eagerPhotos[0] === photo ? "high" : undefined} alt="" />}
      </a>;
    }
    return (
      <button type="button" key={photo.hash} data-frame={photo.hash}
        style={{ "--photo-ratio": photoRatio(photo) } as CSSProperties}
        aria-label={"Open " + photo.title + (photo.capturedAt ? ", " + photo.capturedAt.slice(0, 10) : "")}
        onClick={(event) => open(photo, event.currentTarget)}>
        {loadImage && <ArchiveImage photo={photo} eager={eager} first={eagerPhotos[0] === photo} sizes={sizes} justified={justifyRows} />}
      </button>
    );
  }

  return (
    <article className="photo-chronicle" data-views={view ? "" : undefined}>
      <div className="chronicle-summary">
        <strong>{archive.frames.length} photographs</strong>{span && <span>{span}</span>}
        {(view || documentSelection) && (
          <nav className="chronicle-readers" aria-label="Explore the archive" lang="en">
            {monthYears.length > 0 && <a className="chronicle-book" href={bookHref}>
              {settings.yearbookLabel} <ArrowUpRight size={16} aria-hidden="true" />
            </a>}
            <a href="/light-clock" title={clock.name + " · " + clock.caption}>
              {clock.title} <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </nav>
        )}
      </div>
      <div className="chronicle-toolbar" ref={toolbarRef}>
        <nav className="chronicle-filter" aria-label="Filter by capture year">
          {[null, ...archive.years.map((year) => year.label)].map((year) => documentSelection ? (
            <a key={year ?? "all"} href={year ? `?year=${encodeURIComponent(year)}` : "/archive"} aria-current={(activeYear?.label ?? null) === year ? "true" : undefined}>
              {year ?? <>All<span className="chronicle-all-years"> years</span></>}
            </a>
          ) : (
            <button type="button" key={year ?? "all"} aria-pressed={(activeYear?.label ?? null) === year}
              aria-label={year === null ? "All years" : undefined}
              onClick={() => {
                if (view) return view.chooseYear(year);
                select(year, null);
                const collection = document.getElementById("archive-years");
                if (collection && collection.getBoundingClientRect().top < 0) {
                  collection.scrollIntoView({ behavior: "instant" });
                }
              }}>{year ?? <>All<span className="chronicle-all-years"> years</span></>}</button>
          ))}
        </nav>
        {view?.toolbar}
        <div className="chronicle-toolbar-actions">
          {!view && !!monthYears.length && (
            <details className="chronicle-month-picker" ref={pickerRef}
              onKeyDown={(event) => {
                if (event.key === "Escape" && event.currentTarget.open) {
                  event.preventDefault();
                  closeMonthPicker();
                }
              }}
              onBlur={(event) => {
                // Safari can blur the summary without focusing a tapped month link.
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                  event.currentTarget.open = false;
                }
              }}>
              <summary aria-label="Jump to month">Month <ChevronDown size={14} aria-hidden="true" /></summary>
              <nav className="chronicle-month-menu" aria-label="Jump to month">
                {monthYears.map((year) => (
                  <div className="chronicle-menu-year" key={year.label}>
                    <strong>{year.label}</strong>
                    <ul>
                      {[...year.months.values()].map((month) => (
                        <li key={month.key}>
                          <a href={"#month-" + month.key} aria-label={month.label + " " + year.label}
                            onClick={closeMonthPicker}>{month.label.slice(0, 3)}</a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </nav>
            </details>
          )}
          {showBackToTop && <ArchiveBackToTop />}
        </div>
      </div>
      <GalleryThumbnailsPaused value={Boolean(active)}>
        <div className="chronicle-collection" id="archive-years">
          {view?.prints ? view.prints(open) : visibleYears.map((year) => (
            <section className="chronicle-year" key={year.label} aria-label={year.label}>
              <div className="chronicle-year-label">
                <h2>{year.label}</h2><span>{year.count} {year.count === 1 ? "photograph" : "photographs"}</span>
                {year.months.size > 1 && <nav className="chronicle-month-links" aria-label={year.label + " months"}>
                  {[...year.months.values()].map((month) => <a key={month.key} href={"#month-" + month.key}
                    aria-label={month.label + " " + year.label}>{month.label.slice(0, 3)}</a>)}
                </nav>}
              </div>
              <div ref={year.label === firstYearLabel ? firstYearPhotosRef : undefined}>
                {[...year.months.values()].map((month) => {
                  const rows = justifyRows && gridSize.width > 0 ? layoutRows(month.photos, gridSize) : undefined;
                  const single = month.photos.length === 1;

                  return (
                    <ArchiveMonth key={month.key} id={"month-" + month.key}
                      eager={!justifyRows || eagerPhotos.some(photo => month.photos.includes(photo))}>
                      {loadImages => <>
                      {month.label && <h3 ref={revealDetailOnScroll}>{month.label}<span>{month.photos.length}</span></h3>}
                      <div className={rows ? "chronicle-grid chronicle-grid--justified" : single ? "chronicle-grid chronicle-grid--single" : "chronicle-grid"}>
                        {justifyRows && !gridSize.width && !documentSelection ? null : rows ? rows.map((row) => (
                          <div className="chronicle-row" key={row.photos[0].hash} style={{ width: row.width, height: row.height }}>
                            {row.photos.map((photo) => renderPhoto(photo, `${Math.ceil(row.height * photoRatio(photo))}px`, loadImages))}
                          </div>
                        )) : month.photos.map((photo) => renderPhoto(photo, single ? singleSizes : gridSizes, loadImages))}
                      </div>
                      </>}
                    </ArchiveMonth>
                  );
                })}
              </div>
            </section>
          ))}
          {!archive.frames.length ? <p>No photographs in the archive yet.</p> : !frames.length && view?.empty}
        </div>
      </GalleryThumbnailsPaused>
      {active && <AdvancedPhotoLightbox prioritizeCurrentPhoto photos={frames} index={index}
        immersive={view?.colour} allowPicks={view?.sheet} archiveYear={activeYear?.label}
        onNavigate={(next) => select(activeYear?.label ?? null, frames[next].hash, true)}
        onClose={() => {
          if (window.history.state?.archiveFrameOpened) window.history.back();
          else select(activeYear?.label ?? null, null, true);
        }}
        storyCoverIds={catalog?.storyCoverIds}
        openingPreview={openingPreview}
        retryDetails={retry}
        photoMeta={{ [active.id]: { ...(detail?.photoMeta ?? photoMeta)[active.id],
          date: active.capturedAt?.replace("T", " ") ?? (detail?.photoMeta ?? photoMeta)[active.id]?.date } }}
        photoStories={detail?.photoStories ?? photoStories} />}
    </article>
  );
}
