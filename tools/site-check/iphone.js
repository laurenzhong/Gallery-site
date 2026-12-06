"use strict";

const pendingKey = "gallery:safari-pending";
const pairingKey = "gallery:safari-pairing";
const runKey = "gallery:safari-run";
const form = document.querySelector("#pair");
const input = document.querySelector("#code");
const message = document.querySelector("#message");
const retry = document.querySelector("#retry");

function status(text) {
  message.hidden = false;
  message.textContent = text;
}

async function request(path, code, method = "GET", body) {
  const headers = {"X-Gallery-Pairing": code};
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch("/api/" + path, {method, headers, body, cache: "no-store"});
  if (res.status === 401) throw new Error("配对码有误或接收端已重启。");
  if (!res.ok) throw new Error("电脑接收端返回 HTTP " + res.status + "。");
  return res.json();
}

async function send() {
  form.hidden = true;
  retry.hidden = true;
  try {
    const body = sessionStorage.getItem(pendingKey);
    const code = sessionStorage.getItem(pairingKey);
    if (!body || !code) throw new Error("没有可回传的报告。");
    status("正在把报告传回电脑…");
    await request("report", code, "POST", body);
    sessionStorage.removeItem(pendingKey);
    sessionStorage.removeItem(runKey);
    sessionStorage.removeItem(pairingKey);
    status("已回传。电脑报告页会自动显示本轮的区块耗时和黑灰底记录。");
  } catch (error) {
    retry.hidden = false;
    form.hidden = false;
    form.querySelector("button").textContent = "用当前配对码发送";
    status(error.message + " 可以重新连接电脑后再发送，接收端重启后请重新填入配对码。");
  }
}

async function relay() {
  try {
    const hash = new URLSearchParams(location.hash.slice(1));
    let returned = hash.get("result");
    const zipped = hash.get("gzip");
    if (zipped) {
      const bytes = Uint8Array.from(atob(zipped), character => character.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      returned = await new Response(stream).text();
    }
    if (returned) {
      const report = JSON.parse(returned);
      if (report.id !== sessionStorage.getItem(runKey)) throw new Error("这份报告属于另一个标签页的测试。");
      sessionStorage.setItem(pendingKey, returned);
      history.replaceState(history.state, "", location.pathname);
    }
    if (sessionStorage.getItem(pendingKey)) send();
  } catch (error) {
    status(error.message);
  }
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const code = input.value.trim();
    const {site} = await request("ping", code);
    if (sessionStorage.getItem(pendingKey)) {
      sessionStorage.setItem(pairingKey, code);
      await send();
      button.disabled = false;
      return;
    }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), value =>
      value.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem(pairingKey, code);
    sessionStorage.setItem(runKey, id);
    sessionStorage.removeItem(pendingKey);
    const destination = new URL("/", site);
    destination.hash = new URLSearchParams({"gallery-check": id, receiver: location.origin}).toString();
    status("正在打开线上网站…");
    location.assign(destination);
  } catch (error) {
    status(error.message);
    button.disabled = false;
  }
});

retry.addEventListener("click", send);
relay();
