import { createHash, randomUUID } from "node:crypto";

const sender = "Ethan <EthanZhong0411@gmail.com>";
const subject = Buffer.from("送你一张照片").toString("base64");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// Accept one plain ASCII address only. Never interpolate a display name, a list,
// or a recipient-controlled header into the envelope.
export function isGiftEmail(address) {
  if (typeof address !== "string" || address.length > 254) return false;
  const [local, domain, extra] = address.split("@");
  if (!domain || extra !== undefined || local.length > 64 || domain.length > 253) return false;
  const labels = domain.split(".");
  return local.split(".").every(part => /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(part)) &&
    labels.length > 1 && /^[a-z]/i.test(labels.at(-1)) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function base64(value) {
  return Buffer.from(value).toString("base64").replace(/.{76}(?=.)/g, "$&\r\n");
}

function letter({ title, alt, note, question }, cid) {
  const intro = ["你好，", `谢谢你来 Queenstown 看照片。这次寄给你的是《${title}》。`, note].filter(Boolean);
  const closing = [
    (question || "") + "如果愿意，直接回这封信就好，我会读到。", "Ethan",
    "照片在附件里，留给你个人收藏。若不是你申请的，忽略这封信就好，也可以回复「停止」。",
  ];
  const paragraph = text => `<p style="margin:0 0 1.25em">${escapeHtml(text)}</p>`;
  const html = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>',
    '<div style="max-width:560px;margin:0 auto;font-size:16px;line-height:1.75">',
    ...intro.map(paragraph),
    `<img src="cid:${cid}" alt="${escapeHtml(alt || title)}" width="560" style="display:block;width:100%;max-width:560px;height:auto;margin-bottom:1.25em">`,
    ...closing.map(paragraph),
    "</div></body></html>",
  ].join("\r\n");
  return { text: [...intro, ...closing].join("\r\n\r\n"), html };
}

function validPhoto(buffer, limit) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4 && buffer.length <= limit &&
    buffer.readUInt16BE(0) === 0xffd8 && buffer.readUInt16BE(buffer.length - 2) === 0xffd9;
}

export function buildMessage({ to, photo, attachment, preview, requestId = randomUUID() }) {
  const name = photo?.filename || "Ethan-" + createHash("sha256").update(photo?.id || "").digest("hex").slice(0, 12);
  if (!isGiftEmail(to) || typeof requestId !== "string" || !uuid.test(requestId) ||
      !photo?.title || typeof name !== "string" || !/^[a-z0-9][a-z0-9_-]{0,59}(\.jpg)?$/i.test(name) ||
      !validPhoto(attachment, 2_000_000) || !validPhoto(preview, 180_000)) {
    throw new Error("Invalid photo gift message");
  }
  const filename = name.replace(/(\.jpg)?$/i, ".jpg");
  const mixed = "mixed_" + requestId;
  const alternative = "alt_" + requestId;
  const related = "related_" + requestId;
  const cid = `preview-${requestId}@queenstown.top`;
  const { text, html } = letter(photo, cid);

  // Nest the CID image with the HTML alternative. Only the full photograph
  // carries an attachment filename, including for clients blocking remote images.
  return Buffer.from([
    `From: ${sender}`,
    `Reply-To: ${sender}`,
    `To: ${to}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${requestId}@queenstown.top>`,
    `Subject: =?UTF-8?B?${subject}?=`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${mixed}"`, "",
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alternative}"`, "",
    `--${alternative}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "", base64(text),
    `--${alternative}`,
    `Content-Type: multipart/related; type="text/html"; boundary="${related}"`, "",
    `--${related}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "", base64(html),
    `--${related}`,
    "Content-Type: image/jpeg",
    `Content-ID: <${cid}>`,
    "Content-Disposition: inline",
    "Content-Transfer-Encoding: base64", "", base64(preview),
    `--${related}--`,
    `--${alternative}--`,
    `--${mixed}`,
    "Content-Type: image/jpeg",
    `Content-Disposition: attachment; filename="${filename}"`,
    "Content-Transfer-Encoding: base64", "", base64(attachment),
    `--${mixed}--`, "",
  ].join("\r\n"));
}

export async function sendGift({ to, photo, attachment, preview, requestId, env = process.env, fetchImpl = fetch }) {
  let submitted = false;
  try {
    const { GMAIL_CLIENT_ID: client_id, GMAIL_CLIENT_SECRET: client_secret, GMAIL_REFRESH_TOKEN: refresh_token } = env;
    if (!client_id || !client_secret || !refresh_token) return "unauthorized";
    const raw = buildMessage({ to, photo, attachment, preview, requestId }).toString("base64url");
    const token = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: "refresh_token" }),
    });
    if (token.status === 401) return "unauthorized";
    const authorization = await token.json();
    if (["invalid_grant", "invalid_client", "unauthorized_client"].includes(authorization?.error)) return "unauthorized";
    const access = authorization?.access_token;
    if (!token.ok || typeof access !== "string" || !/^[!-~]+$/.test(access)) return "failed";

    // Once the POST starts, a lost reply or an upstream 5xx may hide a
    // successful submission. Keep the reservation for manual reconciliation.
    const options = {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    };
    submitted = true;
    const result = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", options);
    if (result.status === 401) return "unauthorized";
    if (result.status === 408 || result.status === 499) return "pending";
    if (result.status >= 400 && result.status < 500) return "failed";
    if (!result.ok) return "pending";
    const receipt = await result.json();
    return typeof receipt?.id === "string" && receipt.id.length ? "accepted" : "pending";
  } catch {
    return submitted ? "pending" : "failed";
  }
}
