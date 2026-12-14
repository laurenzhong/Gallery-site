import { createClient } from "@sanity/client";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, transform } from "esbuild";
import { latestPublication } from "../src/lib/publicationActivity.ts";

const projectRoot = path.resolve(import.meta.dirname, "..");
const publicDir = path.join(projectRoot, "public");
const built = process.argv.includes("--built");
const outputDir = built ? path.join(projectRoot, "dist") : publicDir;
const siteUrl = (process.env.VITE_SITE_URL || process.env.SITE_URL || "https://www.queenstown.top").replace(/\/$/, "");

const { filenameSlug, photoSlug, slugify, photoIndex } = await importTsModule(path.join(projectRoot, "src/lib/routes.ts"));

function xmlEscape(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function importTsModule(filePath) {
  const source = await readFile(filePath, "utf8");
  const result = await transform(source, {
    loader: "ts",
    format: "esm",
    target: "es2022",
    sourcemap: false,
  });
  const encoded = Buffer.from(result.code).toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

async function loadEnvFile(filename) {
  try {
    const content = await readFile(path.join(projectRoot, filename), "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const separator = line.indexOf("=");
      if (separator === -1) continue;
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function fetchWithRetry(label, fetcher, attempts = 3) {
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetcher();
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      const delayMs = attempt * 1500;
      console.warn(`Sitemap: ${label} query failed, retrying in ${delayMs}ms (${attempt}/${attempts})`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

async function fetchCmsEntries() {
  await loadEnvFile(".env.local");
  await loadEnvFile(".env");

  const projectId = process.env.VITE_SANITY_PROJECT_ID ?? process.env.SANITY_STUDIO_PROJECT_ID;
  const dataset = process.env.VITE_SANITY_DATASET ?? process.env.SANITY_STUDIO_DATASET ?? "production";
  if (!projectId || projectId === "yourprojectid" || projectId === "your_sanity_project_id") {
    return null;
  }

  const client = createClient({ projectId, dataset, apiVersion: "2025-02-19", useCdn: false });
  const { outputFiles: [compiled] } = await build({
    stdin: {
      contents: `export { cmsPlacementQueryFields } from "./src/lib/cmsQueries";
        export { storyPublicationRows, storyPublicationFields } from "./src/lib/storyPublication";
        export { usesPublishedPageContent } from "./src/lib/pageContentPages";`,
      resolveDir: projectRoot,
    },
    bundle: true, format: "esm", write: false,
  });
  const { cmsPlacementQueryFields, storyPublicationFields, storyPublicationRows, usesPublishedPageContent } =
    await import(`data:text/javascript;base64,${Buffer.from(compiled.contents).toString("base64")}`);
  const query = `{
    ${cmsPlacementQueryFields},
    "stories": ${storyPublicationFields}
  }`;
  const snapshot = await fetchWithRetry("Sanity publication", () => client.fetch(query));
  const stories = storyPublicationRows(snapshot, usesPublishedPageContent(process.env.VITE_PAGE_CONTENT_MODE));
  return {
    photos: snapshot.photos.filter((photo) => photo.filename && photo.title && (photo.src || photo.legacyPublicPath)),
    stories: stories.filter(story => story.visible),
  };
}

async function loadStaticEntries() {
  const [{ photos }, { photoStories }] = await Promise.all([
    importTsModule(path.join(projectRoot, "src", "data", "photos.ts")),
    importTsModule(path.join(projectRoot, "src", "data", "stories.ts")),
  ]);

  const lookup = photoIndex(photos);
  const stories = Object.entries(photoStories).flatMap(([key, storyList]) => {
    const photo = lookup(key);
    return photo ? storyList.map((story) => ({
      title: story.title,
      slug: story.slug || slugify(story.title) || filenameSlug(photo.filename),
    })) : [];
  });

  return { photos, stories };
}

function route(urlPath, lastmod, priority) {
  return {
    loc: `${siteUrl}${urlPath}`,
    lastmod: lastmod ? new Date(lastmod).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
    priority,
  };
}

let entries;
try {
  entries = await fetchCmsEntries();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (process.env.SANITY_BUILD_STRICT === "1") {
    throw new Error(`Sitemap: Sanity query failed in strict mode (${message})`);
  }

  console.warn(`Sitemap: Sanity unavailable (${message}); falling back to local static data.`);
  entries = await loadStaticEntries();
}

if (!entries) {
  console.warn("Sitemap: Sanity credentials not configured, falling back to src/data/*.ts");
  entries = await loadStaticEntries();
}
const routes = [
  route("/", undefined, "1.0"),
  route("/photography", undefined, "0.9"),
  route("/archive", undefined, "0.9"),
  route("/yearbook", undefined, "0.8"),
  route("/exhibitions", undefined, "0.8"),
  route("/exhibition", undefined, "0.7"),
  route("/light-clock", undefined, "0.7"),
  route("/map", undefined, "0.7"),
  route("/field-notes", undefined, "0.7"),
  route("/journal", undefined, "0.7"),
  route("/about", undefined, "0.6"),
  route("/photobalcony", undefined, "0.6"),
  ...entries.photos.map((photo) => route(`/photos/${photoSlug(photo)}`, photo.updatedAt || photo.date, "0.8")),
  ...entries.stories.map((story) => route(`/stories/${story.slug || slugify(story.title)}`, story.updatedAt || story.publishedAt, "0.7")),
];

const uniqueRoutes = [...new Map(routes.map((item) => [item.loc, item])).values()];
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${uniqueRoutes
  .map(
    (item) => `  <url>
    <loc>${xmlEscape(item.loc)}</loc>
    <lastmod>${item.lastmod}</lastmod>
    <priority>${item.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>
`;

const robots = `User-agent: *
Allow: /
Disallow: /studio/

Sitemap: ${siteUrl}/sitemap.xml
`;

await mkdir(outputDir, { recursive: true });
await writeFile(path.join(outputDir, "sitemap.xml"), sitemap, "utf8");
await writeFile(path.join(outputDir, "robots.txt"), robots, "utf8");

if (built) {
  // Standalone static previews have no Worker. Never use the sitemap's
  // build-time fallback for a work that has no publication timestamp.
  const latest = latestPublication(entries.photos, entries.stories, Date.now());
  await writeFile(path.join(outputDir, "gallery-update.json"), JSON.stringify({
    updatedAt: latest ? new Date(latest).toISOString() : null,
  }));
  const shell = await readFile(path.join(outputDir, "index.html"), "utf8");
  const entryConfig = await readFile(path.join(outputDir, "photography-entry.json"), "utf8").then(JSON.parse).catch(() => null);
  const directory = path.join(outputDir, "photo-pages");
  await mkdir(directory, { recursive: true });
  const seen = new Set();
  for (const photo of entries.photos) {
    const slug = photoSlug(photo);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const title = xmlEscape(photo.title + " | Queenstown Gallery");
    const description = xmlEscape(photo.caption || (photo.altText !== photo.filename?.split(".")[0] && photo.altText) || photo.title);
    let image = new URL(photo.src || photo.legacyPublicPath, siteUrl);
    if (image.hostname === "cdn.sanity.io") {
      image.searchParams.set("w", "1200");
      if (entryConfig?.mediaBase && image.href.startsWith(entryConfig.assetBase)) {
        image = new URL(entryConfig.mediaBase + image.href.slice(entryConfig.assetBase.length), siteUrl);
      }
    }
    const url = xmlEscape(new URL("/photos/" + slug, siteUrl).href);
    const html = shell
      .replace(/<title>.*?<\/title>/s, () => `<title>${title}</title>`)
      .replace(/(<meta\s+property="og:title"\s+content=")[^"]*/i, (_, prefix) => prefix + title)
      .replace(/(<meta\s+(?:property="og:description"|name="description")\s+content=")[^"]*/gi, (_, prefix) => prefix + description)
      .replace(/(<meta\s+property="og:image"\s+content=")[^"]*/i, (_, prefix) => prefix + xmlEscape(image.href))
      .replace("</head>", () => `<meta property="og:url" content="${url}"><link rel="canonical" href="${url}"></head>`);
    await writeFile(path.join(directory, slug + ".html"), html);
  }
}

console.log(`Generated sitemap.xml with ${uniqueRoutes.length} URLs`);
