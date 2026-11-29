import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { photos as localPhotos, type Photo } from "../data/photos";
import type { PhotoMeta, PhotoStory } from "../data/stories";
import { useCatalogPhotoDetail, type GalleryContent } from "../lib/galleryContent";
import { imageSrcSet, sizedImageUrl } from "../lib/imageUrl";
import { AdvancedPhotoLightbox } from "./AdvancedPhotoLightbox";
import { BackToTop } from "./BackToTop";

type ArchivePhoto = Photo & { hash: string };
type Month = { key: string; label: string; photos: ArchivePhoto[] };
type Year = { label: string; count: number; months: Map<string, Month> };
export type ArchiveProps = {
  snapshot?: ArchivePhoto[];
  includeLocal: boolean;
  justifyRows: boolean;
  cmsPhotos?: Photo[];
  catalog?: GalleryContent;
  photoMeta: Record<string, PhotoMeta>;
  photoStories: Record<string, PhotoStory[]>;
  showBackToTop?: boolean;
};

type GridSize = { width: number; gap: number };
type ArchiveRow = { photos: ArchivePhoto[]; width: number; height: number };

const gridSizes = "(max-width: 640px) 54vw, (max-width: 1000px) 33vw, (max-width: 1680px) 22vw, 340px";
const singleSizes = "(max-width: 640px) min(66vw, 360px), (max-width: 1000px) min(36vw, 360px), 360px";
const gridWidths = [320, 640, 960];
const justifiedWidths = [320, 480, 640, 768, 960, 1200, 1440];

function photoRatio(photo: Photo) {
  const ratio = photo.width / photo.height;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

function layoutRows(photos: ArchivePhoto[], { width, gap }: GridSize) {
  const targetHeight = Math.min(320, Math.max(Math.min(220, width * 0.64), width * 0.25));
  const rows: ArchiveRow[] = [];
  let row: ArchivePhoto[] = [];
  let ratioSum = 0;

  function finishRow(justify: boolean) {
    const gaps = gap * (row.length - 1);
    const fittedHeight = (width - gaps) / ratioSum;
    const height = justify ? fittedHeight : Math.min(targetHeight, fittedHeight);
    rows.push({ photos: row, width: justify ? width : height * ratioSum + gaps, height });
    row = [];
    ratioSum = 0;
  }

  for (const photo of photos) {
    const ratio = photoRatio(photo);
    const nextHeight = (width - gap * row.length) / (ratioSum + ratio);

    if (row.length && nextHeight <= targetHeight) {
      const currentHeight = (width - gap * (row.length - 1)) / ratioSum;
      // Wrap before adding the next photo when the current row is closer to the target height.
      if (currentHeight <= targetHeight * 1.25 && currentHeight - targetHeight < targetHeight - nextHeight) {
        finishRow(true);
      }
    }

    row.push(photo);
    ratioSum += ratio;
    if ((width - gap * (row.length - 1)) / ratioSum <= targetHeight) finishRow(true);
  }

  if (row.length) finishRow(false);
  return rows;
}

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

function ArchiveImage({ photo, eager, first, sizes, justified }: {
  photo: ArchivePhoto; eager: boolean; first: boolean; sizes: string; justified: boolean;
}) {
  const sources = useMemo(() => photo.previewSrc ? undefined : imageSrcSet(photo.src, justified ? justifiedWidths : gridWidths),
    [photo.src, photo.previewSrc, justified]);
  return <img src={photo.previewSrc ?? sizedImageUrl(photo.src, 640)} srcSet={sources}
    sizes={(eager ? "" : "auto, ") + sizes} width={photo.width} height={photo.height}
    loading={eager ? "eager" : "lazy"} fetchPriority={first ? "high" : undefined} decoding="async" alt="" />;
}

function collectArchive(includeLocal: boolean, cmsPhotos: Photo[] | undefined, snapshot?: ArchivePhoto[]) {
  const originals = new Map<string, ArchivePhoto>();
  if (snapshot) {
    for (const photo of snapshot) {
      if (cmsPhotos && photo.id.startsWith("photo-live-")) continue;
      originals.set(photo.hash, photo);
    }
  }
  for (const photo of cmsPhotos ?? []) {
    if (!photo.hash || (snapshot && !photo.liveVideoUrl)) continue;
    const previous = originals.get(photo.hash);
    // Preserve the published representative of a duplicate original. A Live
    // Photo takes precedence so its motion remains available in the lightbox.
    if (!snapshot && previous && !photo.liveVideoUrl && (previous.liveVideoUrl || previous.id < photo.id)) continue;
    originals.set(photo.hash, { ...photo, hash: photo.hash, capturedAt: __ARCHIVE_CAPTURE_DATES__[photo.hash] ?? photo.capturedAt });
  }
  // Private migration folders are available only in the local preview.
  if (includeLocal && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) {
    for (const photo of localPhotos) {
      if (!photo.hash) continue;
      const catalogEntry = originals.get(photo.hash);
      originals.set(photo.hash, {
        ...photo, ...catalogEntry, hash: photo.hash, src: photo.src,
        previewSrc: photo.previewSrc, capturedAt: photo.capturedAt ?? catalogEntry?.capturedAt,
      });
    }
  }
  const frames = [...originals.values()].sort((a, b) =>
    (b.capturedAt ?? "").localeCompare(a.capturedAt ?? "") || a.filename.localeCompare(b.filename) || a.hash.localeCompare(b.hash)
  );
  const years = new Map<string, Year>();
  const monthName = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
  for (const photo of frames) {
    const date = photo.capturedAt;
    const label = date?.slice(0, 4) ?? "Undated";
    const key = date?.slice(0, 7) ?? "undated";
    const year = years.get(label) ?? { label, count: 0, months: new Map<string, Month>() };
    const month = year.months.get(key) ?? { key, label: date ? monthName.format(new Date(date + "Z")) : "", photos: [] };
    month.photos.push(photo);
    year.months.set(key, month);
    year.count++;
    years.set(label, year);
  }
  return { frames, years: [...years.values()] };
}

function readSelection() {
  const params = new URLSearchParams(window.location.search);
  return { year: params.get("year"), frame: params.get("frame") };
}

export default function YearArchiveExperiment({ includeLocal, justifyRows, cmsPhotos, catalog, snapshot, photoMeta, photoStories, showBackToTop }: ArchiveProps) {
  const archive = useMemo(() => collectArchive(includeLocal, cmsPhotos, snapshot), [includeLocal, cmsPhotos, snapshot]);
  const [openingPreview, setOpeningPreview] = useState<{ photoId: string; src: string }>();
  const [selection, setSelection] = useState(readSelection);
  const [gridSize, setGridSize] = useState<GridSize>({ width: 0, gap: 0 });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDetailsElement>(null);
  const firstYearPhotosRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const read = () => setSelection(readSelection());
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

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
    const fragment = window.location.hash;
    if (!fragment.startsWith("#month-")) return;

    const month = document.getElementById(fragment.slice(1));
    if (!month) return;

    const scrollFrame = window.requestAnimationFrame(() => {
      if (window.location.hash === fragment) month.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(scrollFrame);
  }, [includeLocal, selection.year]);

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
    setSelection({ year, frame });
  }

  const activeYear = archive.years.find((year) => year.label === selection.year);
  const visibleYears = activeYear ? [activeYear] : archive.years;
  const firstYearLabel = visibleYears[0]?.label;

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

  const frames = activeYear ? [...activeYear.months.values()].flatMap((month) => month.photos) : archive.frames;
  const index = selection.frame ? frames.findIndex((photo) => photo.hash === selection.frame) : -1;
  const active = frames[index];
  const { detail, retry } = useCatalogPhotoDetail(catalog, active?.id);
  const fragment = window.location.hash;
  const entryMonth = fragment.startsWith("#month-")
    ? visibleYears.map((year) => year.months.get(fragment.slice(7))).find(Boolean)
    : undefined;
  const firstVisibleFrame = entryMonth ? frames.indexOf(entryMonth.photos[0]) : 0;
  const eagerPhotos = active ? [] : frames.slice(firstVisibleFrame, firstVisibleFrame + 5);
  const dated = archive.years.filter((year) => year.label !== "Undated");
  const monthYears = activeYear ? dated.filter((year) => year === activeYear) : dated;
  const span = dated.length > 1 ? dated[dated.length - 1].label + " — " + dated[0].label : dated[0]?.label;

  function closeMonthPicker() {
    const picker = pickerRef.current;
    if (!picker) return;
    picker.open = false;
    picker.querySelector("summary")?.focus({ preventScroll: true });
  }

  function renderPhoto(photo: ArchivePhoto, sizes: string) {
    const eager = eagerPhotos.includes(photo);
    return (
      <button type="button" key={photo.hash} data-frame={photo.hash}
        style={{ "--photo-ratio": photoRatio(photo) } as CSSProperties}
        aria-label={"Open " + photo.title + (photo.capturedAt ? ", " + photo.capturedAt.slice(0, 10) : "")}
        onClick={(event) => {
          const image = event.currentTarget.querySelector("img");
          setOpeningPreview(image?.complete && image.naturalWidth ? { photoId: photo.id, src: image.currentSrc } : undefined);
          event.currentTarget.focus({ preventScroll: true });
          select(activeYear?.label ?? null, photo.hash);
        }}>
        <ArchiveImage photo={photo} eager={eager} first={eagerPhotos[0] === photo} sizes={sizes} justified={justifyRows} />
      </button>
    );
  }

  return (
    <article className="photo-chronicle">
      <div className="chronicle-summary"><strong>{archive.frames.length} photographs</strong>{span && <span>{span}</span>}</div>
      <div className="chronicle-toolbar" ref={toolbarRef}>
        <nav className="chronicle-filter" aria-label="Filter by capture year">
          {[null, ...archive.years.map((year) => year.label)].map((year) => (
            <button type="button" key={year ?? "all"} aria-pressed={(activeYear?.label ?? null) === year}
              aria-label={year === null ? "All years" : undefined}
              onClick={() => {
                select(year, null);
                const collection = document.getElementById("archive-years");
                if (collection && collection.getBoundingClientRect().top < 0) {
                  collection.scrollIntoView({ behavior: "instant" });
                }
              }}>{year ?? <>All<span className="chronicle-all-years"> years</span></>}</button>
          ))}
        </nav>
        <div className="chronicle-toolbar-actions">
          {!!monthYears.length && (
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
      <div className="chronicle-collection" id="archive-years">
        {visibleYears.map((year) => (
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
                  <div className="chronicle-month" key={month.key} id={"month-" + month.key}>
                    {month.label && <h3>{month.label}<span>{month.photos.length}</span></h3>}
                    <div className={rows ? "chronicle-grid chronicle-grid--justified" : single ? "chronicle-grid chronicle-grid--single" : "chronicle-grid"}>
                      {justifyRows && !gridSize.width ? null : rows ? rows.map((row) => (
                        <div className="chronicle-row" key={row.photos[0].hash} style={{ width: row.width, height: row.height }}>
                          {row.photos.map((photo) => renderPhoto(photo, `${Math.ceil(row.height * photoRatio(photo))}px`))}
                        </div>
                      )) : month.photos.map((photo) => renderPhoto(photo, single ? singleSizes : gridSizes))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {!archive.frames.length && <p>No photographs in the archive yet.</p>}
      </div>
      {active && <AdvancedPhotoLightbox photos={frames} index={index}
        onNavigate={(next) => select(activeYear?.label ?? null, frames[next].hash, true)}
        onClose={() => {
          if (window.history.state?.archiveFrameOpened) window.history.back();
          else select(activeYear?.label ?? null, null, true);
        }}
        openingPreview={openingPreview}
        retryDetails={retry}
        photoMeta={{ [active.filename]: { ...(detail?.photoMeta ?? photoMeta)[active.filename],
          date: active.capturedAt?.replace("T", " ") ?? (detail?.photoMeta ?? photoMeta)[active.filename]?.date } }}
        photoStories={detail?.photoStories ?? photoStories} />}
    </article>
  );
}
