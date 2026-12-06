import http from "node:http";
import { spawn } from "node:child_process";
import { randomInt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const folder = resolve(process.argv[2] || "site-check-results");
const port = Number(process.env.GALLERY_CHECK_PORT || 58137);
const site = new URL(process.env.GALLERY_CHECK_SITE || "https://www.queenstown.top").origin;
const limit = 24 * 1024 * 1024;
const shortID = /^[a-z0-9-]{12,64}$/;
const fileName = /^[a-z0-9-]+\.(?:jpg|json)$/;
const code = String(randomInt(10000000, 100000000));
const html = await readFile(new URL("report.html", import.meta.url));
const reportScript = await readFile(new URL("report.js", import.meta.url));
const iphone = await readFile(new URL("iphone.html", import.meta.url));
const iphoneScript = await readFile(new URL("iphone.js", import.meta.url));
const lan = Object.entries(networkInterfaces()).filter(([name]) =>
  !/vethernet|virtualbox|vmware|wsl|loopback/i.test(name)
).flatMap(([, items]) => items).filter(item =>
  item.family === "IPv4" && !item.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(item.address)
).map(item => "http://" + item.address + ":" + port);
const dashboard = "http://127.0.0.1:" + port;
let desktop = {state: "idle"};
await mkdir(folder, { recursive: true });

function local(req) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)
    && ["127.0.0.1:" + port, "localhost:" + port, "[::1]:" + port].includes(req.headers.host);
}

function authenticated(req) {
  const value = req.headers["x-gallery-pairing"];
  return typeof value === "string" && value.length === code.length
    && Buffer.byteLength(value) === code.length && timingSafeEqual(Buffer.from(code), Buffer.from(value));
}

function send(res, status, value, type = "application/json; charset=utf-8") {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
  res.writeHead(status, {
    "Content-Type": type, "Content-Length": body.length, "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'",
  });
  res.end(body);
}

class BadReport extends Error {}

async function readJSON(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new BadReport("报告超过 24 MB");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadReport("无法解析报告");
  }
}

async function save(report) {
  if (!report || report.schema !== 1 || typeof report.id !== "string" || !shortID.test(report.id)
      || !Array.isArray(report.pages) || !report.pages.length || report.pages.length > 12
      || typeof report.client !== "string" || !Number.isFinite(Date.parse(report.started))) {
    throw new BadReport("报告格式有误");
  }
  const result = join(folder, report.id);
  if (await stat(join(result, "report.json")).catch(() => null)) return;
  const temp = join(folder, ".pending-" + report.id + "-" + randomInt(10000000, 100000000));
  await mkdir(temp);
  try {
    let count = 0;
    for (const [pageIndex, page] of report.pages.entries()) {
      if (!page || !Array.isArray(page.steps) || page.steps.length > 35) throw new BadReport("区块格式有误");
      for (const [stepIndex, step] of page.steps.entries()) {
        if (!step || typeof step.label !== "string") throw new BadReport("区块名称有误");
        if (step.frames === undefined) continue;
        if (!Array.isArray(step.frames) || step.frames.length > 6) throw new BadReport("截图张数有误");
        for (const [frameIndex, frame] of step.frames.entries()) {
          if (!frame || typeof frame.base64 !== "string" || ++count > 160) throw new BadReport("截图格式有误");
          const bytes = Buffer.from(frame.base64, "base64");
          if (bytes.length < 10 || bytes.length > 2 * 1024 * 1024 || bytes.readUInt16BE(0) !== 0xffd8
              || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw new BadReport("截图 JPEG 有误");
          const filename = "p" + (pageIndex + 1) + "-s" + (stepIndex + 1) + "-f" + (frameIndex + 1) + ".jpg";
          await writeFile(join(temp, filename), bytes);
          delete frame.base64;
          frame.file = filename;
        }
      }
    }
    report.received = new Date().toISOString();
    await writeFile(join(temp, "report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
    await rename(temp, result).catch(async error => {
      if (!(await stat(join(result, "report.json")).catch(() => null))) throw error;
    });
    process.stdout.write("收到 " + report.client.replace(/[\r\n]/g, " ") + " 报告 " + report.id + "\n");
  } finally {
    await rm(temp, {recursive: true, force: true});
  }
}

async function reports() {
  const dirs = (await readdir(folder, {withFileTypes: true})).filter(item => item.isDirectory() && shortID.test(item.name));
  const entries = await Promise.all(dirs.map(async item => {
    try {
      const {id, received, client, started} = JSON.parse(await readFile(join(folder, item.name, "report.json"), "utf8"));
      return {id, received, client, started};
    } catch {
      return null;
    }
  }));
  return entries.filter(Boolean).sort((a, b) => String(b.received).localeCompare(String(a.received)));
}

function startDesktop() {
  const child = spawn(process.execPath, [fileURLToPath(new URL("desktop.mjs", import.meta.url)), folder], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  desktop = {state: "running"};
  child.stdout.pipe(process.stdout, {end: false});
  child.stderr.pipe(process.stderr, {end: false});
  child.once("error", error => { desktop = {state: "error", detail: error.message}; });
  child.once("close", code => {
    if (desktop.state === "running") desktop = {state: code === 0 ? "complete" : "error"};
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const path = new URL(req.url, dashboard).pathname;
    if (req.method === "GET" && path === "/iphone") return send(res, 200, iphone, "text/html; charset=utf-8");
    if (req.method === "GET" && path === "/iphone.js") return send(res, 200, iphoneScript, "text/javascript; charset=utf-8");
    if ((req.method === "GET" && path === "/api/ping") || (req.method === "POST" && path === "/api/report")) {
      if (!authenticated(req)) return send(res, 401, {error: "配对码有误"});
      if (req.method === "GET") return send(res, 200, {ok: true, site});
      if (Number(req.headers["content-length"]) > limit) return send(res, 413, {error: "报告超过 24 MB"});
      await save(await readJSON(req));
      return send(res, 201, {ok: true});
    }
    if (local(req) && req.method === "POST" && path === "/api/desktop") {
      if (!authenticated(req)) return send(res, 401, {error: "配对码有误"});
      if (desktop.state === "running") return send(res, 409, {error: "电脑测试正在运行"});
      startDesktop();
      return send(res, 202, desktop);
    }
    if (!local(req) || req.method !== "GET") {
      if (path === "/" && req.method === "GET") return send(res, 200, {ok: true, info: "在 iPhone 测速应用中填写此接收地址。"});
      return send(res, 404, {error: "页面不存在"});
    }
    if (path === "/") return send(res, 200, html, "text/html; charset=utf-8");
    if (path === "/report.js") return send(res, 200, reportScript, "text/javascript; charset=utf-8");
    if (path === "/api/settings") return send(res, 200, {code, lan, dashboard, folder});
    if (path === "/api/desktop") return send(res, 200, desktop);
    if (path === "/api/reports") return send(res, 200, await reports());
    const [area, id, filename, extra] = path.slice(1).split("/");
    if (area === "report" && id && filename && !extra && shortID.test(id) && fileName.test(filename)) {
      const content = await readFile(join(folder, id, filename)).catch(() => null);
      if (content) return send(res, 200, content, filename.endsWith(".jpg") ? "image/jpeg" : "application/json; charset=utf-8");
    }
    return send(res, 404, {error: "页面不存在"});
  } catch (error) {
    if (!res.destroyed && !res.headersSent) {
      send(res, error instanceof BadReport ? 400 : 500, {error: error instanceof BadReport ? error.message : "写入失败"});
    }
    if (!(error instanceof BadReport)) console.error(error);
  }
});

server.listen(port, "0.0.0.0", async () => {
  await writeFile(join(folder, "receiver.json"), JSON.stringify({code, dashboard, lan, pid: process.pid}, null, 2) + "\n");
  console.log("电脑报告页 " + dashboard);
  for (const address of lan) console.log("Safari 无痕测速 " + address + "/iphone");
  console.log("配对码 " + code);
});
