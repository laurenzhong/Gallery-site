import { Component, createRef, type CSSProperties, type ReactNode } from "react";
import type { Frame } from "./catalog";

const tileWidths = [300, 218, 152, 110, 80];
type Props = { density: number; selection: Frame[]; children: ReactNode };
type Snapshot = Map<string, DOMRect>;

// Snapshot the moving tiles just before React reorders them. This keeps rapid
// changes continuous, including a filter change triggered in another tab.
function positions(grid: HTMLDivElement) {
  const result = [];
  for (const tile of Array.from(grid.querySelectorAll<HTMLElement>(".grid > *"))) {
    const rect = tile.getBoundingClientRect();
    if (rect.width && rect.height && rect.bottom >= -40 && rect.top <= window.innerHeight + 40) {
      result.push({ tile, rect, key: tile.dataset.photo ?? tile.dataset.key! });
    }
  }
  return result;
}

export class PrintGrid extends Component<Props, Record<string, never>, Snapshot> {
  private root = createRef<HTMLDivElement>();
  private animations: Animation[] = [];
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  private stop = () => {
    for (const animation of this.animations) animation.cancel();
    this.animations = [];
  };

  componentDidMount() {
    this.reduced.addEventListener("change", this.stop);
  }

  componentWillUnmount() {
    this.reduced.removeEventListener("change", this.stop);
    this.stop();
  }

  getSnapshotBeforeUpdate(previous: Props) {
    if (previous.density === this.props.density && previous.selection === this.props.selection) return null;
    if (!this.root.current?.animate || this.reduced.matches) return null;
    return new Map(positions(this.root.current).map(({ key, rect }) => [key, rect]));
  }

  componentDidUpdate(_previous: Props, _state: Record<string, never>, before?: Snapshot) {
    if (!before || !this.root.current) return;
    this.stop();
    const speed = window.matchMedia("(max-width: 720px)").matches ? .78 : 1;
    const easing = "cubic-bezier(.2,.78,.21,1)";
    positions(this.root.current).slice(0, 60).forEach(({ tile, rect, key }, index) => {
      const old = before.get(key);
      if (!old) {
        this.animations.push(tile.animate(
          [{ opacity: .18, transform: "translateY(13px)" }, { opacity: 1, transform: "none" }],
          { duration: Math.round(390 * speed), delay: Math.min((index + 1) * 15, 130), fill: "backwards", easing },
        ));
        return;
      }
      const x = old.left - rect.left, y = old.top - rect.top;
      if (Math.abs(x) + Math.abs(y) + Math.abs(old.width - rect.width) <= 1) return;
      const transform = `translate(${x}px, ${y}px) scale(${old.width / rect.width}, ${old.height / rect.height})`;
      this.animations.push(tile.animate(
        [{ transformOrigin: "0 0", transform }, { transformOrigin: "0 0", transform: "none" }],
        { duration: Math.round(460 * speed), easing },
      ));
    });
  }

  render() {
    return (
      <div ref={this.root} id="prints" style={{ "--size": `${tileWidths[this.props.density - 1]}px` } as CSSProperties}>
        {this.props.children}
      </div>
    );
  }
}
