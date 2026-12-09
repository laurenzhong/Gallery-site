import { chromium } from "playwright-core";

const [previewUrl, productionUrl] = process.argv.slice(2);
if (!previewUrl || !productionUrl) {
  console.error("Usage: node scripts/qa/preview-delivery-ab.mjs <preview-url> <production-url>");
  process.exit(2);
}

const executablePath = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const rounds = Number(process.env.AB_ROUNDS || 3);
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const bandwidth = 1.5 * 1024 * 1024 / 8;
const throttle = { offline: false, latency: 150, downloadThroughput: bandwidth, uploadThroughput: 750 * 1024 / 8, connectionType: "cellular3g" };

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-first-run"],
});

async function measure(url) {
  const context = await browser.newContext({
    viewport: { width: 1536, height: 864 },
    extraHTTPHeaders: bypass
      ? { "x-vercel-protection-bypass": bypass, "x-vercel-set-bypass-cookie": "true" }
      : undefined,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__lcp = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__lcp = entry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  try {
    const first = await page.goto(url, { waitUntil: "load", timeout: 180000 });
    if (!(await page.title()).includes("Queenstown")) {
      throw new Error(`Unexpected page title "${await page.title()}" at ${page.url()} (protection or redirect?)`);
    }
    await page.waitForTimeout(1500);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", throttle);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const started = Date.now();
    const response = await page.goto(url, { waitUntil: "load", timeout: 180000 });
    const wall = Date.now() - started;
    await page.waitForTimeout(2000);
    const navigation = await page.evaluate(() => {
      const entry = performance.getEntriesByType("navigation")[0];
      return {
        responseStart: Math.round(entry.responseStart),
        responseEnd: Math.round(entry.responseEnd),
        domContentLoaded: Math.round(entry.domContentLoadedEventEnd),
        load: Math.round(entry.loadEventEnd),
        transferSize: entry.transferSize,
        encodedBodySize: entry.encodedBodySize,
        protocol: entry.nextHopProtocol,
        fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime || 0),
        lcp: Math.round(window.__lcp || 0),
      };
    });
    const headers = response ? await response.allHeaders() : {};
    return {
      url,
      firstStatus: first?.status() ?? null,
      status: response?.status() ?? null,
      wall,
      ...navigation,
      cacheControl: headers["cache-control"] ?? "",
      age: headers.age ?? "",
      vercelCache: headers["x-vercel-cache"] ?? "",
    };
  } finally {
    await context.close();
  }
}

const samples = { preview: [], production: [] };
for (let round = 0; round < rounds; round++) {
  const order = round % 2 === 0 ? ["preview", "production"] : ["production", "preview"];
  for (const name of order) {
    try {
      const sample = await measure(name === "preview" ? previewUrl : productionUrl);
      samples[name].push(sample);
      console.log(`${name} round ${round + 1}: status=${sample.status} wall=${sample.wall}ms ` +
        `ttfb=${sample.responseStart}ms transfer=${sample.transferSize} fcp=${sample.fcp}ms lcp=${sample.lcp}ms ` +
        `cache="${sample.cacheControl}" vercel=${sample.vercelCache || "-"}`);
    } catch (error) {
      console.error(`${name} round ${round + 1} failed: ${error.message}`);
      samples[name].push({ url: name === "preview" ? previewUrl : productionUrl, error: error.message });
    }
  }
}

const median = (values) => {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

for (const [name, list] of Object.entries(samples)) {
  const ok = list.filter((sample) => !sample.error);
  console.log(`${name.padEnd(10)} median ttfb=${median(ok.map((s) => s.responseStart))}ms ` +
    `wall=${median(ok.map((s) => s.wall))}ms lcp=${median(ok.map((s) => s.lcp))}ms ` +
    `transfer=${median(ok.map((s) => s.transferSize))}B`);
}

const failed = Object.values(samples).flat().filter((sample) => sample.error);
if (failed.length) process.exitCode = 1;
await browser.close();
