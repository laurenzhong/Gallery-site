const assert = require("node:assert/strict");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

async function verify(browser, url, mode) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const story = new URL(url);
    if (mode === "native") {
      // Remove the article's JS entry only. The actual anchor must navigate
      // and the photo document must start its regular client afterwards.
      await page.route("**/assets/gallery-*.js", route => route.request().frame().url().includes("/stories/")
        ? route.abort() : route.continue());
    }
    await page.goto(story.href, { waitUntil: "domcontentloaded" });
    const related = page.locator(".story-detail-page .detail-related-link").first();
    await related.waitFor();
    const photo = new URL(await related.getAttribute("href"), story);
    if (mode === "direct" || mode === "external") {
      await page.close();
      const direct = await context.newPage();
      await direct.goto(photo.href, { waitUntil: "domcontentloaded", referer: mode === "external" ? "https://example.org/stories/sample" : undefined });
      await direct.locator("dialog.advanced-lightbox[open]").waitFor();
      await direct.keyboard.press("Escape");
      await direct.waitForURL(new URL("/", story).href);
      return;
    }
    if (mode === "new-tab") {
      const opened = context.waitForEvent("page");
      await related.click({ modifiers: ["Control"] });
      const child = await opened;
      await child.locator("dialog.advanced-lightbox[open]").waitFor();
      await child.keyboard.press("Escape");
      await child.waitForURL(story.href);
      await child.locator(".story-detail-page").waitFor();
      return;
    }
    if (mode === "interactive") {
      await page.waitForFunction(() => Object.keys(document.querySelector(".detail-related-link") || {}).some(key => key.startsWith("__reactFiber")));
    }
    await related.click();
    await page.waitForURL(photo.href);
    await page.locator("dialog.advanced-lightbox[open]").waitFor();
    assert.equal(await page.evaluate(() => Boolean(history.state?.galleryLightbox)), mode === "interactive");
    await page.keyboard.press("Escape");
    await page.waitForURL(story.href, { timeout: 6000 });
    await related.waitFor();
    assert.equal(await page.locator("dialog.advanced-lightbox[open]").count(), 0);
  } finally { await context.close(); }
}

(async () => {
  const [url, ...selected] = process.argv.slice(2);
  if (!url) throw Error("Pass the full public story URL");
  const browser = await chromium.launch({ channel: process.env.STORY_BROWSER || "msedge" });
  try {
    for (const mode of selected.length ? selected : ["native", "interactive", "new-tab", "direct", "external"]) {
      await verify(browser, url, mode);
      console.log("Passed", mode);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
