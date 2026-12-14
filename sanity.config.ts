import { zhHansLocale } from "@sanity/locale-zh-hans";
import { IPhoneDevices, PhotoGiftRecords } from "./sanity/components/LazyInputs";
import { route } from "sanity/router";
import { visionTool } from "@sanity/vision";
import { defineConfig } from "sanity";
import { presentationTool } from "sanity/presentation";
import { structureTool } from "sanity/structure";
import { schemaTypes } from "./sanity/schemaTypes";
import { galleryFeatureNames, galleryFeatureTemplates } from "./sanity/schemaTypes/galleryFeatures";
import { galleryStructure } from "./sanity/structure";
import { contentPageKeys, contentPages } from "./src/lib/pageContentPages";

const projectId = process.env.SANITY_STUDIO_PROJECT_ID ?? "yourprojectid";
const dataset = process.env.SANITY_STUDIO_DATASET ?? "production";
// Local development can override this with SANITY_STUDIO_PREVIEW_URL. The
// deployed Studio must never fall back to localhost: localhost would refer to
// the editor's own machine and make Presentation appear unavailable.
const previewOrigin = process.env.SANITY_STUDIO_PREVIEW_URL ?? "https://www.queenstown.top";

function normalizeTokenToolPath() {
  if (typeof window === "undefined") return false;
  const url = new URL(window.location.href);
  if (/^\/studio\/?$/.test(url.pathname) && !url.search && !url.hash) {
    window.history.replaceState(window.history.state, "", "/studio/structure/workbench");
  }
  const toolPath = /^\/studio\/(iphone|gifts)(?=\/|$)/i;
  if (!toolPath.test(url.pathname)) return false;

  // Studio matches tool names case-sensitively. Keep the device and login callback when fixing the path.
  const canonicalPath = url.pathname.replace(toolPath, match => match.toLowerCase());
  if (url.pathname !== canonicalPath) {
    url.pathname = canonicalPath;
    window.history.replaceState(window.history.state, "", url);
  }
  return true;
}

export default defineConfig({
  name: "default",
  title: "Queenstown.top 内容管理",
  projectId,
  dataset,
  basePath: "/studio",
  // Private tools require a project user token. Keep ordinary Studio sessions on dual login.
  auth: { loginMethod: normalizeTokenToolPath() ? "token" : "dual" },
  tools: [{
    name: "iphone",
    title: "iPhone 上传",
    component: IPhoneDevices,
    router: route.create("/", [route.create("/:device")]),
  }, {
    name: "gifts",
    title: "赠礼记录",
    component: PhotoGiftRecords,
    router: route.create("/"),
  }],
  // Env vars SANITY_STUDIO_PROJECT_ID + SANITY_STUDIO_DATASET must be present at build time
  plugins: [
    zhHansLocale(),
    structureTool({ structure: galleryStructure(previewOrigin) }),
    visionTool(),
    presentationTool({
      title: "网站预览",
      previewUrl: { initial: `${previewOrigin.replace(/\/$/, "")}/?studio-preview=1` },
    }),
  ],
  schema: {
    types: schemaTypes,
    templates: (templates) => [
      ...templates.filter(({ schemaType }) => !galleryFeatureNames.has(schemaType) &&
        !["pageContent", "siteCopy", "pageLayout", "homepageLayout", "photobalconyLayout"].includes(schemaType)),
      ...galleryFeatureTemplates,
      ...contentPageKeys.map((key) => ({
        id: `pageContent-${key}`,
        title: contentPages[key].label,
        schemaType: "pageContent",
        value: { pageKey: key },
      })),
    ],
  },
  document: {
    newDocumentOptions: (options) => options.filter(({ templateId }) =>
      !templateId.startsWith("pageContent-") && !galleryFeatureNames.has(templateId)),
    actions: (actions, { schemaType }) => {
      if (galleryFeatureNames.has(schemaType)) {
        return actions.filter(({ action }) => action !== "duplicate" && action !== "delete" && action !== "unpublish");
      }
      return schemaType === "pageContent" ? actions.filter(({ action }) => action !== "duplicate") : actions;
    },
  },
});
