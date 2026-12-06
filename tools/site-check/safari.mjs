import "./probe.js";
import plan from "./plan.json";

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hash = new URLSearchParams(location.hash.slice(1));
const run = hash.get("gallery-check");
const dashboard = hash.get("receiver");
const path = location.pathname.replace(/\/$/, "") || "/";
const routeIndex = plan.findIndex(route => route.path === path);
const start = new Date().toISOString();
const stateKey = "gallery-check:" + run;

function localReceiver(value) {
  if (!value) return;
  const url = new URL(value);
  const octets = url.hostname.split(".").map(Number);
  if (url.origin !== value || !["http:", "https:"].includes(url.protocol) || octets.length !== 4
      || !octets.every(part => Number.isInteger(part) && part >= 0 && part <= 255)) return;
  const [first, second] = octets;
  if (first === 10 || first === 127 || first === 192 && second === 168
      || first === 172 && second >= 16 && second <= 31) return url;
}

async function badge() {
  while (!document.body) await pause(10);
  const node = document.createElement("output");
  node.style.cssText = "position:fixed;z-index:2147483647;bottom:max(12px,env(safe-area-inset-bottom));"
    + "left:50%;transform:translateX(-50%);max-width:90vw;padding:8px 13px;"
    + "border-radius:12px;background:#17221d;color:#fff;font:13px/1.5 system-ui;text-align:center;pointer-events:none";
  document.body.append(node);
  return node;
}

async function measure(step) {
  globalThis.gallerySiteCheck.start(step);
  let latest;
  const deadline = performance.now() + 16000;
  do {
    latest = globalThis.gallerySiteCheck.state();
    if (latest.status !== "running") break;
    await pause(85);
  } while (performance.now() < deadline);
  if (latest.status === "running") latest.status = "timeout";
  return {label: step.label, ...latest};
}

async function suite(receiver) {
  let report;
  if (routeIndex === 0) {
    report = {
      schema: 1, id: run, started: start, site: location.origin,
      client: /iPhone/.test(navigator.userAgent) ? "iPhone · Safari" : "浏览器 · Safari 测速网页",
      device: navigator.userAgent.match(/\b(?:iPhone OS |Version\/)[\d_.]+/g)?.join(" · ") ?? "",
      cache: "当前 Safari 标签页，各步骤共享本轮缓存",
      pages: [],
    };
  } else {
    const saved = sessionStorage.getItem(stateKey);
    if (!saved) throw new Error("找不到本轮测量，请回到电脑接收页重试。");
    report = JSON.parse(saved);
    if (report.id !== run || report.pages.length !== routeIndex) throw new Error("本轮步骤顺序已改变，请重新开始。");
  }
  // The fragment stays on the local handoff, and never becomes an HTTP query.
  history.replaceState(history.state, "", location.pathname + location.search);
  const route = plan[routeIndex];
  const status = badge();
  const steps = [];
  let hidden = document.hidden;
  document.addEventListener("visibilitychange", () => { hidden ||= document.hidden; });
  for (const step of route.steps) {
    status.then(node => { node.textContent = "测速中 · " + step.label; });
    try {
      steps.push(await measure(step));
    } catch (error) {
      steps.push({label: step.label, status: "error", notes: [String(error)]});
    }
  }
    if (hidden) steps[0].notes.push("本页曾离开前台，本页耗时可能包含浏览器后台等待。");
  const navigation = globalThis.gallerySiteCheck.navigation();
  const statusCode = performance.getEntriesByType("navigation")[0]?.responseStatus || null;
  report.pages.push({label: route.label, path: route.path, httpStatus: statusCode, navigation, steps});
  if (routeIndex + 1 < plan.length) {
    sessionStorage.setItem(stateKey, JSON.stringify(report));
    const next = new URL(plan[routeIndex + 1].path, location.origin);
    next.hash = hash.toString();
    location.replace(next);
    return;
  }

  sessionStorage.removeItem(stateKey);
  report.finished = new Date().toISOString();
  const destination = new URL("/iphone", receiver);
  destination.hash = await encodeReport(report);
  (await status).textContent = "测量结束，正在返回电脑接收页…";
  location.replace(destination);
}

async function encodeReport(report) {
  if (typeof CompressionStream === "function") {
    try {
      const compressed = new Blob([JSON.stringify(report)]).stream().pipeThrough(new CompressionStream("gzip"));
      const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
      let raw = "";
      for (const byte of bytes) raw += String.fromCharCode(byte);
      return new URLSearchParams({gzip: btoa(raw)}).toString();
    } catch {}
  }
  const result = new URLSearchParams({result: JSON.stringify(report)}).toString();
  if (result.length < 48000) return result;
  for (const page of report.pages) {
    for (const step of page.steps) {
      if (step.images) step.images = step.images.map(({url, ...image}) => image);
    }
  }
  return new URLSearchParams({result: JSON.stringify(report)}).toString();
}

if (/^[a-f0-9]{32}$/.test(run ?? "") && dashboard && routeIndex >= 0) {
  let receiver;
  try { receiver = localReceiver(dashboard); } catch {}
  if (receiver) suite(receiver).catch(async error => {
    const node = await badge();
    node.textContent = "测速中断 · " + error.message;
  });
}
