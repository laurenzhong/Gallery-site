import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.GALLERY_CHECK_PLAYWRIGHT || "playwright");
const bundle = new URL("../../ios/GallerySiteCheck/", import.meta.url);
const routes = JSON.parse(await readFile(new URL("plan.json", bundle), "utf8"));
const script = await readFile(new URL("probe.js", bundle), "utf8");
const folder = resolve(process.argv[2] || "site-check-results");
const { dashboard, code } = JSON.parse(await readFile(join(folder, "receiver.json"), "utf8"));
const site = "https://www.queenstown.top";
const view = {width: 1440, height: 900};
const started = new Date().toISOString();
const runId = randomUUID();
const pending = join(folder, "pending-desktop-" + runId + ".json");

const prefix = "--disable-features=";
const defaults = "AvoidUnnecessaryBeforeUnloadCheckSync,BoundaryEventDispatchTracksNodeRemoval,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,BlockOriginHeaderModificationOnRedirect,Translate,AutoDeElevate,OptimizationHints,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion";
const safeArg = prefix + defaults + ",AutofillAiWalletPrivatePasses,AutofillAmbientAutofill";

async function send(method, endpoint, body) {
  const res = await fetch(dashboard + "/api/" + endpoint, {
    method, body,
    headers: {"X-Gallery-Pairing": code, "Content-Type": "application/json"},
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error("电脑接收端返回 HTTP " + res.status);
}

async function frame(cdp, phase, elapsedMs) {
  const {data} = await cdp.send("Page.captureScreenshot", {format: "jpeg", quality: 70, captureBeyondViewport: false});
  return {phase, elapsedMs, base64: data};
}

async function measure(page, cdp, step) {
  await page.evaluate(step => globalThis.gallerySiteCheck.start(step), step);
  let state;
  let early = false;
  let intermediate = false;
  const frames = [];
  const deadline = Date.now() + 17000;
  while (Date.now() < deadline) {
    state = await page.evaluate(() => globalThis.gallerySiteCheck.state());
    if (state.status !== "running") break;
    if (!early && state.targetMs !== null) {
      early = true;
      frames.push(await frame(cdp, "刚进入", state.elapsedMs));
    }
    if (early && !intermediate && state.elapsedMs >= (step.entry ? 950 : 700)) {
      intermediate = true;
      frames.push(await frame(cdp, "加载中", state.elapsedMs));
    }
    await wait(65);
  }
  if (state.status === "running") state.status = "timeout";
  frames.push(await frame(cdp, state.status === "complete" ? "完成" : "停止等待", state.elapsedMs));
  return {label: step.label, ...state, frames};
}

async function visit(page, cdp, route) {
  const result = {label: route.label, path: route.path, httpStatus: null, navigation: null, steps: []};
  try {
    const response = await page.goto(site + route.path, {waitUntil: "commit", timeout: 22000});
    result.httpStatus = response?.status();
    await page.waitForFunction(() => Boolean(globalThis.gallerySiteCheck), null, {timeout: 8000});
  } catch (error) {
    result.steps = route.steps.map(step => ({label: step.label, status: "error", notes: [error.message]}));
    return result;
  }
  for (const step of route.steps) {
    let measured;
    try {
      measured = await measure(page, cdp, step);
    } catch (error) {
      measured = {label: step.label, status: "error", notes: [error.message]};
    }
    result.steps.push(measured);
    console.log(route.label + " · " + step.label + " · " + measured.status + " · " + (measured.visualReadyMs ?? "—") + " ms");
  }
  result.navigation = await page.evaluate(() => globalThis.gallerySiteCheck.navigation());
  return result;
}

await send("GET", "ping");
const browser = await chromium.launch({
  channel: "msedge", headless: true,
  ignoreDefaultArgs: [prefix + defaults], args: [safeArg, "--enable-automation", "--renderer-process-limit=3"],
});
const pages = [];
try {
  const cdp = await browser.newBrowserCDPSession();
  const launch = await cdp.send("Browser.getBrowserCommandLine");
  assert.deepEqual(launch.arguments.filter(argument => argument.startsWith(prefix)), [safeArg]);
  const context = await browser.newContext({viewport: view, deviceScaleFactor: 1});
  await context.addInitScript({content: script});
  const page = await context.newPage();
  const pageCdp = await context.newCDPSession(page);
  for (const route of routes) pages.push(await visit(page, pageCdp, route));
} finally {
  await browser.close();
}
const report = JSON.stringify({schema: 1, id: runId, site, started, finished: new Date().toISOString(),
  client: "电脑 · Edge", device: process.platform + " · " + view.width + " × " + view.height,
  cache: "独立临时浏览会话，本轮内共享缓存", pages});
try {
  await send("POST", "report", report);
} catch (error) {
  await writeFile(pending, report, "utf8");
  throw error;
}
console.log(dashboard + "/ · 报告 " + runId);
