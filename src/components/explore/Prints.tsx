import { Fragment, useRef, useState } from "react";
import type { ArchivePhoto } from "../../lib/yearArchive";
import { revealDetailOnScroll } from "../../lib/revealOnScroll";
import { GalleryThumbnail } from "../GalleryThumbnail";
import { thumb, type Frame } from "./catalog";
import { nearestStep, sample } from "./printColours";
import { PrintGrid } from "./PrintGrid";
import "./prints.css";

export type OpenPrint = (photo: ArchivePhoto, button: HTMLButtonElement) => void;

type PrintProps = {
  selection: Frame[];
  colour: boolean;
  sheet: boolean;
  sheetLabel: string;
  tone: string | null;
  swatches: string[];
  density: number;
  onlyPicks: boolean;
  saved: ReadonlySet<string>;
  picks: ReadonlySet<string>;
  onTone: (tone: string | null) => void;
  onDensity: (density: number) => void;
  onPicks: () => void;
  open: OpenPrint;
};

function Spectrum({ swatches, step, choose }: { swatches: string[]; step: number; choose: (tone: string, step: number) => void }) {
  const dragging = useRef(false);
  const [draft, setDraft] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const value = draft ?? step;
  const position = hover ?? value;
  const hint = sample(swatches, position);
  function finish() {
    dragging.current = false;
    setDraft(null);
    setHover(null);
  }
  return (
    <div className="strip" style={{ background: `linear-gradient(to right,${swatches.join()})` }}>
      <input type="range" min="0" max="1000" aria-label="Pick a colour from the spectrum" aria-valuetext={sample(swatches, value)} value={value}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          dragging.current = true;
          setHover(null);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (dragging.current || event.pointerType !== "mouse") return;
          const rect = event.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(1000, (event.clientX - rect.left) / rect.width * 1000)));
        }}
        onPointerLeave={() => setHover(null)} onPointerCancel={finish} onBlur={finish}
        onInput={event => {
          const next = event.currentTarget.valueAsNumber;
          setHover(null);
          // Update just the colour hint while dragging. Keyboard edits commit immediately.
          if (dragging.current) setDraft(next);
          else choose(sample(swatches, next), next);
        }}
        onPointerUp={event => {
          if (!dragging.current || !event.isPrimary) return;
          const next = event.currentTarget.valueAsNumber;
          finish();
          choose(sample(swatches, next), next);
        }} />
      <output aria-hidden="true" style={{ left: `${position / 10}%`, backgroundColor: hint }}>{hint.toUpperCase()}</output>
    </div>
  );
}

function ColourPicker({ tone, swatches, onTone }: Pick<PrintProps, "tone" | "swatches" | "onTone">) {
  const selected = tone ?? swatches[Math.floor(swatches.length / 2)];
  const [cursor, setCursor] = useState<{ tone: string; step: number }>();
  const step = cursor && tone === cursor.tone ? cursor.step : nearestStep(swatches, selected);
  return (
    <div className="color-nav">
      <button type="button" className="flow" aria-pressed={!tone} onClick={() => onTone(null)}>Colour flow</button>
      <div className="wheel">
        <Spectrum swatches={swatches} step={step} choose={(next, position) => {
          setCursor({ tone: next, step: position });
          onTone(next);
        }} />
        <div className="tones" role="group" aria-label="Archive colours">
          {swatches.map(hex => (
            <button type="button" key={hex} data-tone={hex} aria-label={hex} title={hex} aria-pressed={tone === hex}
              style={{ backgroundColor: hex }} onClick={() => onTone(hex)} />
          ))}
        </div>
      </div>
      <label className="custom">
        <input type="color" aria-label="Custom colour" value={selected} onChange={event => onTone(event.currentTarget.value)} />
        <span>Custom</span>
      </label>
    </div>
  );
}

function groupByMonth(frames: Frame[]) {
  const groups = new Map<string, Frame[]>();
  for (const frame of frames) {
    const month = frame.at.slice(0, 7) || "Undated";
    const group = groups.get(month);
    if (group) group.push(frame);
    else groups.set(month, [frame]);
  }
  return Array.from(groups, ([month, list]) => ({ month, list }));
}

export default function Prints({ selection, colour, sheet, sheetLabel, tone, swatches, density, saved, picks, onlyPicks,
  onTone, onDensity, onPicks, open }: PrintProps) {
  const panel = useRef<HTMLDivElement>(null);
  const groups = colour ? [{ month: "", list: selection }] : groupByMonth(selection);
  return (
    <div className="chronicle-prints" data-sheet={sheet} data-colour={colour} ref={panel}>
      {colour && <ColourPicker key={swatches.join()} tone={tone} swatches={swatches} onTone={onTone} />}
      <div className="print-filters">
        <output>{colour ? (tone ? tone.toUpperCase() : "By hue") : sheetLabel}　/　{selection.length}</output>
        {sheet && <>
          <button type="button" id="picks" aria-pressed={onlyPicks} onClick={onPicks}>Picks only</button>
          <label>Density <input type="range" aria-label="Density" min="1" max="5" value={density}
            onChange={event => onDensity(event.target.valueAsNumber)} /></label>
        </>}
      </div>
      <PrintGrid density={sheet ? density : 2} selection={selection}>
        {groups.map(({ month, list }) => (
          <Fragment key={month}>
            {month && <h3 ref={revealDetailOnScroll} id={"month-" + month}>{month}<span>{list.length}</span></h3>}
            <div className="grid">
              {list.map((frame, index) => {
                const picked = sheet && picks.has(frame.hash);
                const bookmarked = sheet && saved.has(frame.hash);
                return (
                  <div className="pigment" key={frame.hash} data-key={frame.hash}>
                    <button type="button" className="tile" data-photo={frame.hash} data-frame={frame.hash}
                      aria-label={`Open ${frame.title}${picked ? ", picked" : ""}${bookmarked ? ", saved" : ""}`}
                      title={frame.title} onClick={event => open(frame.photo, event.currentTarget)}>
                      <GalleryThumbnail src={thumb(frame)} alt="" loading="lazy" decoding="async" />
                      {sheet && <span>{String(index + 1).padStart(2, "0")}　{frame.filename}{bookmarked && <b aria-hidden="true">●</b>}</span>}
                      {picked && <>
                        <em>Pick</em>
                        <svg aria-hidden="true" viewBox="0 0 200 145" preserveAspectRatio="none">
                          <path pathLength="1" d="M145 10 C70 -1 6 17 6 74 S92 153 160 124 Q202 104 190 58 T115 6" />
                        </svg>
                      </>}
                    </button>
                    {colour && frame.palette.length > 0 && <div className="chips">
                      {frame.palette.map(hex => (
                        <button type="button" key={hex} data-shade={hex} aria-label={`Find similar colours to ${hex}`} title={hex}
                          style={{ backgroundColor: hex }} onClick={() => {
                            onTone(hex);
                            panel.current?.querySelector<HTMLButtonElement>(".flow")?.focus({ preventScroll: true });
                            panel.current?.scrollIntoView({ block: "start" });
                          }} />
                      ))}
                    </div>}
                  </div>
                );
              })}
            </div>
          </Fragment>
        ))}
      </PrintGrid>
    </div>
  );
}
