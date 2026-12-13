import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { JSDOM, VirtualConsole } from "jsdom";
import { avifPrintPath } from "../src/lib/galleryImagePaths.ts";
import { homePrintPath, printPath } from "../src/lib/publishedPrints.ts";

// Look at the shipped HTML with scripts and remote resources disabled. Inspect
// CSS rules directly because jsdom does not compute background-size shorthand.
function previewRules(document) {
  const rules = [];
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (!rule.selectorText || !rule.style) continue;
      const value = rule.style["background-image"] || rule.style.background;
      const encoded = value?.match(/url\(["']?data:image\/(?:avif|webp|jpeg);base64,([A-Za-z0-9+/]+=*)["']?\)/);
      if (encoded) rules.push({ selector: rule.selectorText, bytes: encoded[1] });
    }
  }
  return element => rules.find(rule => element.matches(rule.selector))?.bytes;
}

function matchesCover(hero, preloads) {
  const sources = [...(hero.closest("picture")?.querySelectorAll("source") ?? [])];
  const expected = sources.length ? sources : [hero];
  return hero.sizes === "100vw" && expected.length === preloads.length && expected.every(source => {
    const media = source.getAttribute("media") ?? (sources.length > 1 ? "(width < 960px)" : null);
    return source.sizes === hero.sizes && source.srcset && preloads.some(link =>
      link.getAttribute("fetchpriority") === "high" && link.getAttribute("imagesizes") === source.sizes &&
      link.getAttribute("imagesrcset") === source.srcset && link.getAttribute("media") === media &&
      link.getAttribute("type") === source.getAttribute("type"));
  });
}

// A card newly placed on the homepage can still be using its archive prints.
// Exhibition and archive covers only opt into AVIF with a complete ladder.
function checkCandidates(img, asset, avif, formats, files, errors, warnings) {
  const label = img.dataset.homeSlot;
  const widths = new Set();
  const modern = new Set();
  for (const [srcset, isAvif] of [[img.dataset.homeSrcset, false], [avif, true]]) {
    if (!srcset) continue;
    for (const candidate of srcset.split(",")) {
      const [, file, width] = candidate.trim().match(/\/(assets\/prints-v1\/\S+) (\d+)w$/) ?? [];
      const name = file?.split("/").pop();
      if (!file?.startsWith("assets/prints-v1/" + asset + "/") || !name.startsWith(width + ".") ||
          !files[file] || !(isAvif ? name.endsWith(".avif") : /\.(jpg|webp)$/.test(name))) {
        errors.push(label + ": invalid image candidate or missing JPEG/WebP fallback.");
        return;
      }
      if (isAvif) modern.add(file);
      else widths.add(Number(width));
    }
  }
  let required;
  if (formats?.length) {
    required = formats.map(format => homePrintPath(asset, format));
    const intermediate = avifPrintPath(asset, 1200);
    if (files[intermediate] && !formats.some(f => (f.width ?? f) === 1200)) required.push(intermediate);
  } else {
    required = [...widths].map(width => [printPath(asset, width, "avif"), avifPrintPath(asset, width)].find(path => files[path]));
    if (required.includes(undefined) && !avif) {
      warnings.push(label + ": incomplete AVIF set, using the responsive fallback.");
      return;
    }
  }
  if (required.some(file => !modern.has(file))) errors.push(label + ": missing published AVIF candidates in the typed picture source.");
}

export function checkHomePerformance(html, config, files = {}, unavailablePreview) {
  const errors = [], warnings = [];
  const metrics = { gzipBytes: gzipSync(html).length, scheduled: 0, previews: 0 };
  if (metrics.gzipBytes > 160_000) errors.push("Home HTML exceeds 160 KB gzip. Check inline previews, data and fonts.");
  else if (metrics.gzipBytes > 145_000) warnings.push("Home HTML is approaching its 160 KB gzip budget.");
  if (!config) {
    warnings.push("No CMS homepage configuration. Only the shell size was checked.");
    return { errors, warnings, metrics };
  }

  const { window } = new JSDOM(html, { virtualConsole: new VirtualConsole() });
  try {
    const document = window.document;
    const previewFor = previewRules(document);
    const hero = document.querySelector("img[data-entry-cover]");
    const preloads = [...document.querySelectorAll('link[rel="preload"][as="image"]')];
    if (!hero || !hero.srcset || hero.getAttribute("fetchpriority") !== "high" || !preloads.length) {
      errors.push("Home cover needs responsive sizes, high priority and an image preload.");
    } else {
      const sources = [hero, ...document.querySelectorAll(".hero picture source")];
      if (!matchesCover(hero, preloads)) {
        errors.push("Home image preload does not match the responsive cover.");
      }
      const frame = previewFor(hero);
      if (frame) metrics.previews++;
      if (config.coverFrame && sources.some(source => source.srcset === config.mirror?.srcset)) {
        if (frame !== config.coverFrame.image) errors.push("Home cover has a missing or incorrect published preview.");
      } else if (!frame) warnings.push("No home cover preview yet. Check the next image release.");
    }

    const slots = new Set();
    for (const img of document.querySelectorAll("main img:not(noscript img)")) {
      if (img === hero) continue;
      const slot = img.dataset.homeSlot;
      if (slot && !img.dataset.homeSrc) errors.push("Empty scheduled photo slot " + slot + ".");
      if (slot && slots.has(slot)) errors.push(`Duplicate home photo slot ${slot}.`);
      if (slot) slots.add(slot);
      if (img.dataset.homeSrc) metrics.scheduled++;
      const picture = img.closest("picture");
      const direct = (img.hasAttribute("src") && !img.src.startsWith("data:")) ||
        img.hasAttribute("srcset") || picture?.querySelector("source[srcset]");
      if (direct) {
        const message = `Home photo ${slot || img.className || "(unassigned)"} starts outside the visible photo queue.`;
        // Panoramas render several native lazy panels of the same source.
        if (!slot && img.getAttribute("loading") === "lazy" && !img.closest(".feature-card, .featured-exhibition")) {
          warnings.push(message);
        } else errors.push(message);
      }
    }

    const scripts = [...document.scripts].map(script => script.textContent);
    if (metrics.scheduled && !scripts.some(script => script.includes("window.__releaseHomepagePhotos"))) {
      errors.push("The homepage photo queue is missing its startup script.");
    }
    if (!document.querySelector("#photography") && scripts.some(script => script.includes("window.__photographyEntry.sections=[{"))) {
      errors.push("Published homepage sections are missing from the initial document.");
    }

    for (const tile of document.querySelectorAll("#photography .feature-card, #photography .featured-exhibition")) {
      const img = tile.querySelector("img:not(noscript img)");
      const label = img?.dataset.homeSlot || tile.className;
      if (!img?.dataset.homeSrc || !img.dataset.homeSlot || !img.sizes || !img.dataset.homeSrcset) {
        errors.push(`${label}: expected a scheduled image with responsive candidates.`);
        continue;
      }
      const asset = img.dataset.homeSrc.match(/\/prints-v1\/([^/]+)\//)?.[1];
      const avif = img.closest("picture")?.querySelector('source[type="image/avif"][data-print-avif]')?.dataset.homeAvif;
      const preview = previewFor(tile);
      if (!asset) {
        if (tile.dataset.print || avif || preview || img.dataset.homeSrcset.includes("/prints-v1/")) {
          errors.push(label + ": origin image still references a previous release.");
        }
        warnings.push(`${label}: using responsive origin delivery. Check the next image release.`);
        continue;
      }
      const isExhibition = tile.classList.contains("featured-exhibition");
      if (tile.dataset.print !== asset) errors.push(`${label}: preview key and full image differ.`);
      const expected = isExhibition ? files[`assets/prints-v1/${asset}/160.webp`] : config.printPreviews?.[asset];
      if (preview) metrics.previews++;
      if (!preview && isExhibition && asset === unavailablePreview) {
        warnings.push(label + ": exhibition preview fetch failed, verify the full cover and retry the build.");
      } else if (expected) {
        const actual = isExhibition && preview
          ? createHash("sha256").update(Buffer.from(preview, "base64")).digest("hex") : preview;
        if (actual !== expected) errors.push(`${label}: missing or incorrect published preview.`);
      } else if (preview) errors.push(label + ": preview has no matching release file.");
      else warnings.push(label + ": no preview in this image release.");
      checkCandidates(img, asset, avif, isExhibition ? undefined : config.homeFormats?.[asset], files, errors, warnings);
    }
  } finally {
    window.close();
  }
  return { errors, warnings, metrics };
}
