import { ArrowUpRight, ChevronDown, Grid3x3, Heart, LayoutDashboard } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ArchiveSettings } from "../../lib/galleryFeatures";
import type { collectArchive } from "../../lib/yearArchive";
import { useMarks } from "./useLocalChoices";
import type { OpenPrint } from "./archivePrintView";
import "./archiveViews.css";

type Archive = ReturnType<typeof collectArchive>;
export type ArchiveView = Archive & {
  colour: boolean;
  sheet: boolean;
  loadingPrints: boolean;
  yearbook: ReactNode;
  toolbar: ReactNode;
  empty: ReactNode;
  chooseYear: (year: string | null) => void;
  prints?: (open: OpenPrint) => ReactNode;
};

// Keep the toolbar mounted (and focused) while the optional layout loads.
// A late response must not change the URL, filters or current selection.
function usePrintView(enabled: boolean) {
  const [view, setView] = useState<typeof import("./archivePrintView") | null>();
  useEffect(() => {
    if (!enabled || view !== undefined) return;
    let active = true;
    void import("./archivePrintView").then(
      module => { if (active) setView(module); },
      () => { if (active) setView(null); },
    );
    return () => { active = false; };
  }, [enabled, view]);
  return view;
}

type Props = {
  archive: Archive;
  settings: ArchiveSettings;
  selection: { year: string | null; frame: string | null };
  storyCoverIds?: string[];
  onChange: () => void;
  children: (view: ArchiveView) => ReactNode;
};

function selectedYears(years: Archive["years"], month: string, saved?: ReadonlySet<string>, picks?: ReadonlySet<string>) {
  if (!month && !saved && !picks) return years;
  return years.flatMap(year => {
    const months: typeof year.months = new Map();
    let count = 0;
    for (const [key, group] of year.months) {
      if (month && key !== month) continue;
      const photos = group.photos.filter(photo => (!saved || saved.has(photo.hash)) && (!picks || picks.has(photo.hash)));
      if (!photos.length) continue;
      months.set(key, { ...group, photos });
      count += photos.length;
    }
    return count ? [{ ...year, months, count }] : [];
  });
}

export default function ArchiveViews({ archive, settings, selection, storyCoverIds, onChange, children }: Props) {
  const { marks: saved } = useMarks("qt.saved");
  const { marks: picks } = useMarks("qt.picks");
  const params = new URLSearchParams(location.search);
  const colour = params.get("view") === "colour";
  const sheet = params.get("layout") === "sheet";
  const onlySaved = params.get("saved") === "1";
  const onlyPicks = sheet && params.get("picks") === "1";
  const requestedDensity = Number(params.get("density"));
  const density = Number.isInteger(requestedDensity) && requestedDensity >= 1 && requestedDensity <= 5 ? requestedDensity : settings.density;
  const hex = params.get("tone")?.toLowerCase();
  const tone = colour && hex && /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
  const year = archive.years.find(item => item.label === selection.year);
  const scope = useMemo(() => year ? [year] : archive.years, [archive.years, year]);
  const months = scope.filter(item => item.label !== "Undated");
  const requestedMonth = params.get("month") ?? "";
  const group = months.find(item => item.months.has(requestedMonth))?.months.get(requestedMonth);
  const month = group?.key ?? "";

  // Keep the viewing sequence fixed until the dialog closes, even when a
  // photograph is removed from Saved or Picks. A shared frame can also be
  // opened by someone whose local marks are different.
  const [frozen, setFrozen] = useState<{ saved: Set<string>; picks: Set<string> }>();
  if (selection.frame && !frozen) {
    setFrozen({ saved: new Set(saved).add(selection.frame), picks: new Set(picks).add(selection.frame) });
  } else if (!selection.frame && frozen) setFrozen(undefined);
  const savedFilter = onlySaved ? frozen?.saved ?? saved : undefined;
  const picksFilter = onlyPicks ? frozen?.picks ?? picks : undefined;
  const years = useMemo(() => selectedYears(scope, month, savedFilter, picksFilter), [scope, month, savedFilter, picksFilter]);
  const chronological = useMemo(() => years === archive.years ? archive.frames :
    years.flatMap(item => Array.from(item.months.values()).flatMap(group => group.photos)), [years, archive]);
  const showPrints = colour || sheet;
  const view = usePrintView(showPrints);
  const Prints = view?.Prints;
  const prints = useMemo(() => showPrints && view ? view.archiveFrames(chronological, storyCoverIds) : [],
    [chronological, storyCoverIds, showPrints, view]);
  const swatches = useMemo(() => colour && view ? settings.palette ?? view.colourScale(view.archiveFrames(archive.frames, storyCoverIds)) : [],
    [archive.frames, storyCoverIds, colour, settings.palette, view]);
  const ordered = useMemo(() => colour && view ? view.byColour(prints, tone) : prints, [colour, prints, tone, view]);
  const frames = useMemo(() => colour ? ordered.map(frame => frame.photo) : chronological, [chronological, colour, ordered]);

  function update(changes: Record<string, string | null>, replace = false) {
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("frame");
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) {
      history[replace ? "replaceState" : "pushState"]({}, "", url);
      onChange();
    }
    const collection = document.getElementById("archive-years");
    if (collection && collection.getBoundingClientRect().top < 0) {
      collection.scrollIntoView({ behavior: "instant", block: "start" });
    }
  }

  const bookYear = month.slice(0, 4) || (year && year.label !== "Undated" ? year.label : "");
  const bookHref = bookYear ? "/yearbook?year=" + bookYear + (month ? "&month=" + month : "") : "/yearbook";
  const yearbook = months.length > 0 && <a className="chronicle-book" href={bookHref}>
    {settings.yearbookLabel} <ArrowUpRight size={16} aria-hidden="true" />
  </a>;
  const toolbar = <>
    {months.length > 0 && (
      <label className="chronicle-month-filter" data-active={!!month}>
        <span>{group ? group.label.slice(0, 3) + (year ? "" : " ’" + month.slice(2, 4)) : "Month"}</span>
        <ChevronDown size={14} aria-hidden="true" />
        <select value={month} aria-label="Filter by month" onChange={event => update({ month: event.target.value })}>
          <option value="">All months</option>
          {months.map(item => <optgroup key={item.label} label={item.label}>
            {Array.from(item.months.values()).map(group =>
              <option key={group.key} value={group.key}>{group.label} {item.label}</option>)}
          </optgroup>)}
        </select>
      </label>
    )}
    <div className="chronicle-browse">
      <div className="chronicle-sort" role="group" aria-label="Sort photographs">
        <button type="button" aria-pressed={!colour} onClick={() => update({ view: null })}>{settings.timelineLabel}</button>
        <button type="button" aria-pressed={colour} onClick={() => update({ view: "colour" })}>{settings.colourLabel}</button>
      </div>
      <button type="button" className="chronicle-saved" aria-label="Saved only" title="Saved only"
        aria-pressed={onlySaved} onClick={() => update({ saved: onlySaved ? null : "1" })}>
        <Heart size={18} aria-hidden="true" fill={onlySaved ? "currentColor" : "none"} />
      </button>
      <div className="chronicle-layout" role="group" aria-label="Layout">
        <button type="button" aria-label="Gallery" title="Gallery" aria-pressed={!sheet} onClick={() => update({ layout: null })}>
          <LayoutDashboard size={18} aria-hidden="true" />
        </button>
        <button type="button" aria-label={settings.sheetLabel} title={settings.sheetLabel} aria-pressed={sheet} onClick={() => update({ layout: "sheet" })}>
          <Grid3x3 size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  </>;

  return children({
    years, frames, colour, sheet, yearbook, toolbar,
    loadingPrints: showPrints && view === undefined,
    chooseYear: next => update({ year: next, month: null }),
    empty: showPrints && !view ? null : <p role="status" className="chronicle-empty">
      {onlySaved && !saved.size ? "Save a photograph with the heart to find it here." :
        onlyPicks && !picks.size ? "Mark a photograph as a pick to find it here." : "No photographs match these filters."}
      <button type="button" onClick={() => update({ picks: null, saved: null, month: null, year: null })}>Clear filters</button>
    </p>,
    prints: !showPrints ? undefined : open => {
      if (view === null) return <p role="alert" className="chronicle-empty">
        Could not load this view. <a href={location.href}>Reload archive</a>
      </p>;
      if (!Prints) return <p role="status" className="chronicle-empty">Loading photographs…</p>;
      return <Prints {...{ colour, sheet, tone, swatches, density, saved, picks, onlyPicks, open }}
        selection={ordered} sheetLabel={settings.sheetLabel} onTone={next => update({ tone: next }, true)}
        onDensity={next => update({ density: String(next) }, true)} onPicks={() => update({ picks: onlyPicks ? null : "1" })} />;
    },
  });
}
