type Dimensions = { width: number; height: number };

// A cover fills both axes. The source must still cover the height when its
// sides are cropped, including before React takes over the server markup.
function coverWidth(photo: Dimensions, width: string, height: string) {
  if (!(photo.width > 0 && photo.height > 0)) return width;
  const ratio = Number((photo.width / photo.height).toFixed(5));
  return `max(${width}, ${height} * ${ratio})`;
}

export function featureCardSizes(photo: Dimensions, count: number) {
  // The mobile grid always has three tracks. Only larger screens expand
  // one- and two-card sections (pageModules.css).
  const column = count === 1 ? "100vw" : count === 2 ? "50vw" : "33.3333vw";
  // Preserve fine edges on the tall mobile cards. Allow just over 2x
  // downsampling, without exceeding the previous full-viewport request.
  const mobile = coverWidth(photo, "33.3333vw", "min(60vw, 260px)");
  return [
    `(max-width: 640px) min(100vw, ${mobile} * 2.1)`,
    `(max-width: 1000px) ${coverWidth(photo, column, "max(39.06vw, 390px)")}`,
    coverWidth(photo, column, "max(39.06vw, 430px)"),
  ].join(", ");
}

export function journalCoverSizes(photo: Dimensions, align: "left" | "right" | "grid") {
  // Journal uses 4:3 crops. Its two desktop tracks are 1.05fr and 1fr.
  const scale = photo.height > 0 ? Math.max(1, 0.75 * photo.width / photo.height) : 1;
  if (align === "grid") {
    const half = +(scale / 2).toFixed(5);
    return [
      `(max-width: 359px) calc((100vw - 32px) * ${+scale.toFixed(5)})`,
      `(max-width: 640px) calc((100vw - 46px) * ${half})`,
      `(max-width: 960px) calc((92vw - 24px) * ${half})`,
      `calc((min(100vw, 1320px) - min(8vw, 96px) - 48px) * ${+(scale / 3).toFixed(5)})`,
    ].join(", ");
  }
  const track = (align === "left" ? 1.05 : 1) / 2.05;
  return [
    `(max-width: 640px) calc((100vw - 32px) * ${+scale.toFixed(5)})`,
    `(max-width: 1000px) ${+(92 * scale).toFixed(5)}vw`,
    `calc((min(100vw, 1320px) - min(8vw, 96px) - min(4vw, 56px)) * ${+(track * scale).toFixed(5)})`,
  ].join(", ");
}

export function storyCoverSizes(photo: Dimensions) {
  const width = "calc(min(100vw, 1180px) - min(8vw, 96px))";
  // Keep extra resolution for detailed full-width photographs, including
  // the 1600w rendition on a 390px phone at DPR 3.
  return `(max-width: 640px) calc((100vw - 32px) * 1.35), calc(${coverWidth(photo, width, "min(72vh, 780px)")} * 1.35)`;
}

export function squareRailSizes(photo: Dimensions) {
  // The square track reserves 8px (mobile) or 10px (desktop) for scrolling.
  const side = "clamp(310px, 24.6vw, 322px)";
  return [
    `(max-width: 640px) ${coverWidth(photo, "265px", "257px")}`,
    coverWidth(photo, side, `calc(${side} - 10px)`),
  ].join(", ");
}

export function balconyHeroSizes(photo: Dimensions) {
  // Allow 1% rounding on the cropped axis only. A 3:2 hero in the 430px
  // mobile frame needs 1935px at DPR 3, just beyond the 1920w print.
  return [
    `(max-width: 640px) ${coverWidth(photo, "100vw", "calc(max(430px, 86vw) * 0.99)")}`,
    `(max-width: 1000px) ${coverWidth(photo, "100vw", "clamp(500px, 68vw, 680px)")}`,
    coverWidth(photo, "100vw", "clamp(560px, 52.8vw, 760px)"),
  ].join(", ");
}

export function balconyGridSizes(photo: Dimensions, lead: boolean) {
  // Only the lead image spans two tracks. It retains its 16:9 crop on mobile.
  const mobile = coverWidth(photo, "100vw", lead ? "56.25vw" : "75vw");
  const column = lead ? "100vw" : "50vw";
  const desktop = coverWidth(photo, column, lead ? "56.25vw" : "31.25vw");
  return `(max-width: 640px) ${mobile}, ${desktop}`;
}
