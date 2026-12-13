import { execSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";

// The Vercel project already has VITE_SANITY_PROJECT_ID and VITE_SANITY_DATASET
// set. Reuse them so we don't need duplicate SANITY_STUDIO_* env vars.
process.env.SANITY_STUDIO_PROJECT_ID = process.env.SANITY_STUDIO_PROJECT_ID || process.env.VITE_SANITY_PROJECT_ID || "yourprojectid";
process.env.SANITY_STUDIO_DATASET = process.env.SANITY_STUDIO_DATASET || process.env.VITE_SANITY_DATASET || "production";

rmSync("dist-studio", { recursive: true, force: true });
rmSync("public/studio", { recursive: true, force: true });

execSync("sanity build dist-studio --yes", {
  stdio: "inherit",
  env: process.env,
  cwd: process.cwd(),
});

// Browser translation can reparent text nodes that Studio's React renderer owns.
// Mark the Studio document before its JavaScript runs so the browser leaves those nodes alone.
const studioIndexPath = "dist-studio/index.html";
const importRecovery = readFileSync(new URL("./studio-import-recovery.js", import.meta.url), "utf8");
// Start the login connection while parsing the Studio bundle. These small
// language resources are otherwise discovered only after Studio initializes.
const project = process.env.SANITY_STUDIO_PROJECT_ID;
const connection = /^[a-z0-9-]+$/.test(project)
  ? `<link rel="preconnect" href="https://${project}.api.sanity.io" crossorigin="use-credentials">`
  : "";
const files = readdirSync("dist-studio/static");
const entry = files.find(name => /^sanity-[a-zA-Z0-9_-]+\.js$/.test(name));
const main = entry ? `<link rel="modulepreload" fetchpriority="high" href="/static/${entry}">` : "";
const startup = files
  .filter(name => /^(?:studio|structure)-[a-zA-Z0-9_-]+\.js$/.test(name))
  .map(name => `<link rel="modulepreload" fetchpriority="low" href="/static/${name}">`)
  .join("");
const studioIndex = readFileSync(studioIndexPath, "utf8")
  .replace(/<html\b[^>]*>/i, (tag) => tag
    .replace(/\s(?:lang|translate)="[^"]*"/gi, "")
    .replace(/>$/, ' lang="zh-Hans" translate="no">'))
  .replace(/<head\b[^>]*>/i, (head) => `${head}${main}<meta name="google" content="notranslate"><script>${importRecovery}</script>${connection}${startup}`);
writeFileSync(studioIndexPath, studioIndex);
