import { readFile } from "node:fs/promises";
import { checkHomePerformance } from "./home-performance.mjs";
import { checkRouteBudgets } from "./route-budgets.mjs";

async function optionalJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

const [routes, html, config, manifest, unavailablePreview] = await Promise.all([
  checkRouteBudgets("dist"),
  readFile("dist/home-public.html", "utf8"),
  optionalJson("dist/photography-entry.json"),
  optionalJson("dist/assets/gallery-image-manifest.json"),
  optionalJson("dist-ssr/unavailable-preview.json"),
]);
const home = checkHomePerformance(html, config, manifest?.files, unavailablePreview);
if (!config && (manifest || process.env.VITE_SANITY_PROJECT_ID)) home.errors.push("Missing photography-entry.json for the configured site.");
const { shell, routes: pages, archivePrints } = routes.metrics;
console.log("Route assets in bytes after gzip, excluding the shared shell from each page");
console.table({ shell, ...pages, archivePrints });
console.log("Homepage", home.metrics);
for (const warning of [...home.warnings, ...routes.warnings]) console.warn("WARN", warning);
const errors = [...home.errors, ...routes.errors];
for (const error of errors) console.error("FAIL", error);
if (errors.length) process.exitCode = 1;
else console.log("Performance checks passed.");
