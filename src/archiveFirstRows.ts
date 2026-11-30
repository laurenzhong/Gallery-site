import { layoutRows } from "./lib/yearArchive";

const grids = document.querySelectorAll<HTMLElement>("#root .chronicle-grid");
const first = grids[0];
if (first) {
  const width = first.getBoundingClientRect().width;
  const gap = parseFloat(getComputedStyle(first).columnGap) || 0;
  for (const grid of grids) {
    const links = Array.from(grid.querySelectorAll<HTMLElement>(".chronicle-photo-link"));
    const photos = links.map(link => ({ width: Number(link.style.getPropertyValue("--photo-ratio")), height: 1, link }));
    const fragment = document.createDocumentFragment();
    if (!width || !photos.length) continue;
    for (const row of layoutRows(photos, { width, gap })) {
      const container = document.createElement("div");
      container.className = "chronicle-row";
      container.style.width = row.width + "px";
      container.style.height = row.height + "px";
      for (const photo of row.photos) {
        const img = photo.link.querySelector("img");
        if (img) img.sizes = Math.ceil(row.height * photo.width) + "px";
        container.append(photo.link);
      }
      fragment.append(container);
    }
    grid.className = "chronicle-grid chronicle-grid--justified";
    grid.replaceChildren(fragment);
  }
}
