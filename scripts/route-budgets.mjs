import fs from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

// Decimal KB, JavaScript then CSS. Count each HTTP resource separately.
// Each route adds these assets to the common shell.
// Both URLs open the same reader, including its chapter photos and sound controls.
const exhibitionReader = [32, 10];
const routeLimits = {
  "/journal": [14, 6],
  "/map": [125, 22],
  "/field-notes": [50, 8],
  "/map/route": [90, 16],
  "/archive": [28, 8],
  "/yearbook": [65, 10],
  "/light-clock": [65, 10],
  "/exhibitions": exhibitionReader,
  "/exhibition": exhibitionReader,
  "/photobalcony": [14, 6],
};

export async function checkRouteBudgets(distDir) {
  const root = distDir instanceof URL ? fileURLToPath(distDir) : distDir;
  const errors = [], warnings = [], metrics = { routes: {} };
  const sizes = new Map();

  async function measure(name, files, limits) {
    const group = { jsGzipBytes: 0, cssGzipBytes: 0, files: 0 };
    if (!Array.isArray(files) || (limits && !files.length)) {
      errors.push(`${name}: missing route assets in the Vite preload map`);
      return group;
    }
    for (const file of new Set(files)) {
      if (typeof file !== "string" || !/^assets\/[\w./-]+\.(?:m?js|css)$/.test(file) || file.includes("..")) {
        errors.push(`${name}: invalid route asset ${file}`);
        continue;
      }
      if (!sizes.has(file)) {
        try {
          sizes.set(file, gzipSync(await fs.readFile(join(root, file))).length);
        } catch (error) {
          errors.push(`${name}: cannot measure ${file} (${error.code ?? error.message})`);
          sizes.set(file, 0);
        }
      }
      group[file.endsWith(".css") ? "cssGzipBytes" : "jsGzipBytes"] += sizes.get(file);
      group.files++;
    }
    if (!limits) {
      warnings.push(`${name}: new route, review JS and CSS sizes and add a budget in scripts/route-budgets.mjs`);
      return group;
    }
    for (const [type, bytes, kb] of [["JS", group.jsGzipBytes, limits[0]], ["CSS", group.cssGzipBytes, limits[1]]]) {
      const message = `${name} ${type}: ${bytes} gzip bytes (budget ${kb * 1000})`;
      if (bytes > kb * 1000) errors.push(message);
      else if (bytes >= kb * 900) warnings.push(message);
    }
    return group;
  }

  try {
    // Always emitted by the client plugin, even without a gallery image release.
    const { shell, routes, prints, printChunks } = JSON.parse(await fs.readFile(join(root, ".vite/route-preloads.json"), "utf8"));
    metrics.shell = await measure("shell", shell, [180, 28]);
    for (const route of new Set([...Object.keys(routeLimits), ...Object.keys(routes)])) {
      metrics.routes[route] = await measure(route, routes[route], routeLimits[route]);
    }
    // The navigation entry and permanent show links must share the same reader.
    if (JSON.stringify(routes["/exhibitions"]) !== JSON.stringify(routes["/exhibition"])) {
      errors.push("Both exhibition URLs must preload the same reader assets");
    }
    metrics.archivePrints = await measure("archive print views", prints, [30, 8]);

    // Use source membership from the bundler: an optional module may have
    // been merged into a shared chunk with an unrelated filename.
    const defaultArchive = new Set([...shell, ...(routes["/archive"] ?? [])]);
    if (!Array.isArray(printChunks) || !printChunks.length) {
      errors.push("Missing optional archive modules in the Vite preload map");
    } else {
      for (const file of new Set([...printChunks, ...prints])) {
        if (defaultArchive.has(file)) errors.push(`/archive: optional print views loaded by default via ${file}`);
      }
    }
  } catch (error) {
    errors.push(`Cannot check .vite/route-preloads.json: ${error.message}`);
  }
  return { errors, warnings, metrics };
}
