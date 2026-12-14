// Desktop OAuth with loopback + PKCE. Never route authorization codes or
// refresh tokens through the website, clipboard, process arguments or Studio.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const sender = "EthanZhong0411@gmail.com";
const scope = "https://www.googleapis.com/auth/gmail.send";
const nonce = () => randomBytes(32).toString("base64url");

// Only messages created here are safe to display. Never print a Google response,
// an exception from fetch, a callback URL or a credential value.
class ConsentError extends Error {}
const missingPermission = "还没有授予发信权限。请勾选「代表您发送电子邮件」，再点「继续」。";

function checkScopes(value) {
  const granted = new Set(value.trim().split(/\s+/));
  if (!granted.has(scope)) throw new ConsentError(missingPermission);
  const allowed = new Set(["openid", "email", "https://www.googleapis.com/auth/userinfo.email", scope]);
  if ([...granted].some(item => !allowed.has(item))) {
    throw new ConsentError("Google 返回了额外权限。请核对专用客户端的授权范围。");
  }
}

export function authorization(client, callback) {
  const verifier = nonce();
  const state = nonce();
  const params = new URLSearchParams({
    client_id: client.client_id, redirect_uri: callback, response_type: "code",
    access_type: "offline", prompt: "consent", login_hint: sender,
    scope: "openid email " + scope, state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  return {
    url: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
    async redeem(query, fetchImpl = fetch) {
      if (query.get("state") !== state) throw new ConsentError("该授权会话已失效，请重新开始。");
      if (query.get("error") === "access_denied") throw new ConsentError("本次授权未获同意，未保存凭证。");
      if (!query.get("code") || query.has("error")) throw new ConsentError("Google 没有返回有效的授权码。");
      if (query.has("scope")) checkScopes(query.get("scope"));
      const token = await fetchImpl("https://oauth2.googleapis.com/token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({
          code: query.get("code"), client_id: client.client_id, client_secret: client.client_secret,
          grant_type: "authorization_code", code_verifier: verifier, redirect_uri: callback,
        }),
      }).catch(() => { throw new ConsentError("本机无法连接 Google 令牌服务，请检查网络后重试。"); });
      if (!token.ok) throw new ConsentError("Google 未接受授权码（HTTP " + token.status + "），请重新授权。");
      const data = await token.json().catch(() => null);
      if (!data?.access_token) throw new ConsentError("Google 没有返回访问令牌。");
      checkScopes(data.scope ?? query.get("scope") ?? "");
      if (!data.refresh_token) throw new ConsentError("Google 没有返回离线授权。请重新确认发信权限。");
      const profile = await fetchImpl("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: "Bearer " + data.access_token },
        redirect: "error", signal: AbortSignal.timeout(10000),
      }).catch(() => { throw new ConsentError("本机无法连接 Google 邮箱身份核验服务，请检查网络。"); });
      if (!profile.ok) throw new ConsentError("邮箱身份核验失败（HTTP " + profile.status + "）。");
      const identity = await profile.json().catch(() => null);
      if (identity?.email_verified !== true || identity.email?.toLowerCase() !== sender.toLowerCase()) {
        throw new ConsentError("请使用已验证的 " + sender + " 完成授权。");
      }
      return data.refresh_token;
    },
  };
}

export async function listenForConsent(client, save, fetchImpl = fetch) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const start = "/connect/" + nonce();
  let session;
  let busy = false;
  let stopped = false;
  function close() {
    stopped = true;
    clearTimeout(timeout);
    server.close();
  }
  const timeout = setTimeout(() => {
    console.error("等待授权超时，未保存凭证。");
    process.exitCode = 1;
    close();
  }, 600000);
  server.on("request", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (req.method !== "GET" || "http://" + req.headers.host !== origin || stopped || busy) {
      res.writeHead(403).end();
      return;
    }
    if (req.url === start) {
      session = authorization(client, origin + "/");
      res.writeHead(302, { Location: session.url }).end();
      return;
    }
    const params = new URLSearchParams(req.url.split("?")[1]);
    if (!session || !req.url.startsWith("/?") || params.get("state") !== new URL(session.url).searchParams.get("state")) {
      res.writeHead(404).end();
      return;
    }
    busy = true;
    const attempt = session;
    session = undefined;
    timeout.refresh();
    try {
      const refresh = await attempt.redeem(params, fetchImpl);
      await save(refresh);
      res.end("已验证 Ethan 的 Gmail 发信授权。可以关闭本页。没有发送邮件。");
      close();
    } catch (error) {
      const reason = error instanceof ConsentError ? error.message : "本地无法完成授权，请检查凭证和保存目录。";
      console.warn(reason);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>重新授权 · Queenstown</title><main><h1>还没有完成授权</h1><p>' + reason + '</p>' +
        '<p><a href="' + start + '">重新打开 Google 授权页</a>（10 分钟内有效）</p></main></html>');
    } finally {
      busy = false;
    }
  });
  return { url: origin + start, close };
}

async function run(file) {
  const { installed: client } = JSON.parse(await readFile(file, "utf8"));
  if (!client?.client_id?.endsWith(".apps.googleusercontent.com") || !client.client_secret) {
    throw new Error("Expected desktop client");
  }
  const dir = join(process.env.LOCALAPPDATA || homedir(), "Queenstown", "photo-gift");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const local = await listenForConsent(client, async refresh => {
    const filename = join(dir, "gmail-" + Date.now() + ".env");
    const values = [client.client_id, client.client_secret, refresh];
    if (!values.every(v => /^[A-Za-z0-9_./+=-]+$/.test(v))) throw new ConsentError("凭证格式异常，未保存。");
    await writeFile(filename, [
      "GMAIL_CLIENT_ID=" + client.client_id, "GMAIL_CLIENT_SECRET=" + client.client_secret,
      "GMAIL_REFRESH_TOKEN=" + refresh, "",
    ].join("\n"), { flag: "wx", mode: 0o600 });
    console.log("已核对发件邮箱。凭证保存在项目外，请勿共享或提交。", filename);
  });
  console.log("请在本机浏览器打开，十分钟内有效。勾选「代表您发送电子邮件」再继续。\n" + local.url);
}

if (import.meta.main) {
  run(process.argv[2]).catch(() => {
    console.error("请提供 Google 桌面应用客户端 JSON 文件的本机路径，检查文件及回环端口可用。");
    process.exitCode = 1;
  });
}
