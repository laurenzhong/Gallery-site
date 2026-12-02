import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Plugin } from "vite";
import { privacyLanguage, type NoticeLanguage } from "../src/lib/privacyLanguage.ts";
import { PrivacyNoticeContent, privacyPageTitle } from "../src/components/PrivacyNoticeContent.tsx";

const sourcePath = "privacy/index.html";

function localizedHtml(shell: string, language: NoticeLanguage) {
  const root = '<div id="root"></div>';
  if (!shell.includes(root)) throw new Error("Privacy document has no empty entry root");
  const content = renderToStaticMarkup(createElement(PrivacyNoticeContent, { language }));
  return shell.replace(root, () => '<div data-privacy-language="' + language + '">' + content + '</div>' + root)
    .replace('<html lang="zh-CN">', language === "zh" ? '<html lang="zh-CN">' : '<html lang="en">')
    .replace("<title>Privacy · Queenstown.top</title>", "<title>" + privacyPageTitle(language) + "</title>");
}

function entryLanguage(path: string | undefined, preferred: string | undefined): NoticeLanguage | undefined {
  const url = new URL(path || "/", "http://localhost");
  if (url.pathname !== "/privacy" && url.pathname !== "/privacy/") return;
  return privacyLanguage(url.searchParams, preferred || "");
}

export function privacyDocuments(): Plugin {
  return {
    name: "privacy-documents",
    enforce: "post",
    generateBundle(_options, bundle) {
      const page = bundle[sourcePath];
      if (page?.type !== "asset" || typeof page.source !== "string") throw Error("Missing privacy HTML in client build");
      this.emitFile({ type: "asset", fileName: "privacy/zh.html", source: localizedHtml(page.source, "zh") });
      page.source = localizedHtml(page.source, "en");
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const language = entryLanguage(req.url, req.headers["accept-language"]);
        if (!language) return next();
        try {
          const shell = await readFile(sourcePath, "utf8");
          const html = await server.transformIndexHtml("/" + sourcePath, localizedHtml(shell, language));
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.setHeader("vary", "Accept-Language");
          res.end(html);
        } catch (error) { next(error); }
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const language = entryLanguage(req.url, req.headers["accept-language"]);
        if (language) {
          req.url = language === "zh" ? "/privacy/zh.html" : "/" + sourcePath;
          res.setHeader("vary", "Accept-Language");
        }
        next();
      });
    },
  };
}
