"use strict";
const setup = document.querySelector("#setup");
const results = document.querySelector("#results");
const list = document.querySelector("#runs");
const picker = document.querySelector("#pick");
const desktop = document.querySelector("#desktop");
const desktopState = document.querySelector("#desktop-state");
let shown;
let pairing;

function element(parent, tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("接收端未响应");
  return response.json();
}

const duration = (value) => typeof value === "number" ? (value / 1000).toFixed(2) + " 秒" : "—";
function metrics(parent, values, labels) {
  const row = element(parent, "div", undefined, "metrics");
  for (const [key, label] of Object.entries(labels)) {
    if (values?.[key] !== null && values?.[key] !== undefined) {
      element(row, "span", label + " " + duration(values[key]));
    }
  }
}

async function show(id) {
  const prefix = "/report/" + encodeURIComponent(id) + "/";
  const report = await read(prefix + "report.json");
  if (list.value !== id) return;
  results.replaceChildren();
  const info = element(results, "section", undefined, "page");
  element(info, "h2", report.client);
  element(info, "p", [report.device, report.cache, new Date(report.started).toLocaleString()].filter(Boolean).join(" · "), "meta");
  const hasFrames = report.pages.some(page => page.steps.some(step => step.frames?.length));
  element(info, "p", "导航耗时从打开页面开始，区块耗时从滚动进入开始。"
    + (hasFrames ? "加载图与完成图可点击放大。" : "Safari 网页报告记录黑灰底与加载耗时。"), "note");
  const link = element(info, "a", "原始数据 JSON");
  link.href = prefix + "report.json";
  const flagged = report.pages.flatMap(page => page.steps.filter(step => step.placeholders?.some(shade =>
    shade.lastMs - shade.firstMs > 75)).map(step => step.label));
  if (flagged.length) element(info, "p", "加载底色待核对 · " + flagged.join("、"), "warn");
  for (const page of report.pages) {
    const section = element(results, "section", undefined, "page");
    element(section, "h2", page.label + " " + page.path);
    if (page.httpStatus !== null && page.httpStatus !== undefined) element(section, "span", "HTTP " + page.httpStatus, "meta");
    metrics(section, page.navigation, {dnsMs: "DNS", connectionMs: "连接", tlsMs: "TLS", ttfbMs: "首字节",
      htmlEndMs: "HTML 传完", domInteractiveMs: "DOM 可用", firstContentfulPaintMs: "首屏内容绘制"});
    for (const step of page.steps) {
      const item = element(section, "article", undefined, "step");
      element(item, "h3", step.label);
      if (step.status !== "complete") {
        element(item, "p", ({timeout: "测量超时", missing: "未发现区块", error: "测量失败"})[step.status] || "等待未完成", "warn");
      }
      metrics(item, step, {targetMs: "区块出现", firstPhotoMs: "首张照片", mainPhotoMs: "主图",
        thumbnailsMs: "可见缩略图", visualReadyMs: "可见内容完成"});
      if (step.images?.length) {
        const incomplete = step.images.filter(image => image.decodedMs === null);
        const partial = incomplete.filter(image => image.intrinsicWidth).length;
        element(item, "p", "可见媒体 " + (step.images.length - incomplete.length) + " / " + step.images.length + " 已解码"
          + (partial ? " · " + partial + " 个已获取图像尺寸并仍在等待解码" : ""), "note");
      }
      if (step.viewport) element(item, "span", step.viewport.width + " × " + step.viewport.height + " CSS px · DPR " + step.viewport.dpr, "meta");
      for (const message of step.notes || []) element(item, "p", message, "note");
      for (const shade of step.placeholders || []) {
        element(item, "p", "加载时观测到" + shade.kind + "底色 · " + shade.group + " · " + shade.color
          + " · " + duration(shade.firstMs) + " 至 " + duration(shade.lastMs), "warn");
      }
      if (step.frames?.length) {
        const shots = element(item, "div", undefined, "shots");
        for (const frame of step.frames) {
          const figure = element(shots, "figure");
          const url = prefix + encodeURIComponent(frame.file);
          const anchor = element(figure, "a");
          anchor.href = url;
          const image = element(anchor, "img");
          image.loading = "lazy";
          image.src = url;
          image.alt = step.label + " · " + frame.phase;
          element(figure, "figcaption", frame.phase + " · " + duration(frame.elapsedMs));
        }
      }
    }
  }
  shown = id;
}

let newest;
async function refresh() {
  try {
    const current = await read("/api/desktop");
    desktop.disabled = !pairing || current.state === "running";
    desktopState.textContent = ({running: "正在测量线上站点…", complete: "电脑报告已回传", error: "电脑测速失败，请检查接收端日志"})[current.state] || "";
    const reports = await read("/api/reports");
    if (!reports.length) return;
    const preceding = list.value;
    list.replaceChildren(...reports.map(report => {
      const option = document.createElement("option");
      option.value = report.id;
      option.textContent = report.client + " · " + new Date(report.started).toLocaleString();
      return option;
    }));
    list.value = newest !== reports[0].id ? reports[0].id : preceding || reports[0].id;
    newest = reports[0].id;
    picker.hidden = false;
    if (list.value !== shown) await show(list.value);
  } catch {
    if (!shown) results.textContent = "连接暂时中断，正在重试。";
  }
}

list.addEventListener("change", () => { show(list.value).catch(() => { shown = undefined; }); });
desktop.addEventListener("click", async () => {
  desktop.disabled = true;
  try {
    const response = await fetch("/api/desktop", {method: "POST", headers: {"X-Gallery-Pairing": pairing}});
    if (!response.ok) throw new Error();
    desktopState.textContent = "正在测量线上站点…";
  } catch {
    desktopState.textContent = "无法启动电脑测速，请刷新后重试。";
    desktop.disabled = false;
  }
});
read("/api/settings").then(settings => {
  pairing = settings.code;
  setup.replaceChildren();
  element(setup, "strong", "iPhone Safari 无痕测速");
  for (const address of settings.lan) {
    const link = element(setup, "a", address + "/iphone");
    link.href = address + "/iphone";
  }
  element(setup, "p", "配对码 " + settings.code);
  element(setup, "p", "电脑和 iPhone 使用同一局域网。报告回传到本机，当前页面自动更新。", "note");
  refresh();
}).catch(() => { setup.textContent = "接收端未启动。"; });
refresh();
setInterval(refresh, 3000);
