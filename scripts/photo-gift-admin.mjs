import { createInterface } from "node:readline/promises";
import { createStore } from "../server/photo-gift-store.mjs";

async function main(action) {
  const store = createStore();
  if (action === "pause" || action === "resume") {
    await store[action]();
    console.log(await store.ready() ? "已解除后台暂停，仍受 CMS 和环境开关控制。" : "已暂停或今日名额已用完。");
    return;
  }
  if (!["inspect", "stop", "allow", "confirm-sent", "confirm-failed"].includes(action)) {
    throw new Error("Unknown action");
  }
  // Keep recipients out of shell history, process arguments and console logs.
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const email = (await prompt.question("收件邮箱（仅在本机计算校验值）> ")).trim();
    if (action === "stop" || action === "allow") await store.suppress(email, action === "stop");
    const state = await store.inspect(email);
    console.log(state);
    if (!action.startsWith("confirm-")) return;
    if (state.status !== "pending" || !state.time || Date.now() / 1000 - state.time < 120) {
      console.log("只允许核对已等待至少两分钟的未决记录。");
      return;
    }
    console.log("先在 Gmail 搜索 rfc822msgid:" + state.requestId + "@queenstown.top 核对已发送邮件。");
    const id = await prompt.question("确认" + (action === "confirm-sent" ? "已发出" : "未发出并解除占位") + "请键入上方请求 ID > ");
    if (id !== state.requestId) return;
    await store.finish(email, id, action === "confirm-sent" ? "accepted" : "failed");
    console.log(await store.inspect(email));
  } finally {
    prompt.close();
  }
}

main(process.argv[2]).catch(() => {
  console.error("操作未完成。请检查配置与邮箱，命令可选 pause / resume / inspect / stop / allow / confirm-sent / confirm-failed。");
  process.exitCode = 1;
});
