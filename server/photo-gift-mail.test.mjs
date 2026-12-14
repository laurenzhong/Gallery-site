import assert from "node:assert/strict";
import test from "node:test";
import { buildMessage, isGiftEmail, sendGift } from "./photo-gift-mail.mjs";

const to = "reader+postcard@example.org";
const requestId = "5c7ebb3a-4c46-4c6d-94bd-a8c43cc8cd5e";
const photo = {
  id: "sea", title: "蓝色海面日落", alt: '海面" onload="evil()', note: "<b>飞鸟</b> & 海浪",
  question: "你上一次在海边看日落，是在哪里？", filename: "Ethan-Blue-Sea.jpg",
  url: "https://example.invalid/private-source",
};
const attachment = Buffer.from("ffd8" + "ab".repeat(250) + "ffd9", "hex");
const preview = Buffer.from("ffd8eeffd9", "hex");
const gift = { to, photo, attachment, preview, requestId };
const env = { GMAIL_CLIENT_ID: "test-client", GMAIL_CLIENT_SECRET: "test-secret", GMAIL_REFRESH_TOKEN: "test-refresh" };

test("accept one plain recipient, never a mailbox list or header injection", () => {
  assert.ok(isGiftEmail(to));
  for (const address of [null, "", "name <a@b.co>", "me@local", "me@@example.net", "me@a..org",
    "me@-a.org", "me..a@example.net", "a@example.org,b@example.org", "me@example.org\r\nBcc:b@example.org",
    "a".repeat(65) + "@example.net"]) {
    assert.ok(!isGiftEmail(address));
    assert.throws(() => buildMessage({ ...gift, to: address }));
  }
  for (const filename of ["..\\secret", "https://example.net", 'image.jpg"\r\nBcc: b@example.org']) {
    assert.throws(() => buildMessage({ ...gift, photo: { ...photo, filename } }));
  }
  assert.throws(() => buildMessage({ ...gift, requestId: "bad\r\nX-Fake: value" }));
  assert.throws(() => buildMessage({ ...gift, attachment: Buffer.from("invalid") }));
});

test("the RFC message has a reply address, searchable ID, two readable alternatives, one CID and one attachment", () => {
  const mime = buildMessage(gift).toString();
  assert.ok(!/(?<!\r)\n/.test(mime));
  assert.ok(mime.includes("From: Ethan <EthanZhong0411@gmail.com>\r\nReply-To: Ethan <EthanZhong0411@gmail.com>"));
  assert.ok(mime.includes(`Message-ID: <${requestId}@queenstown.top>`));
  assert.ok(mime.includes(`To: ${to}\r\n`));
  const encodedSubject = mime.match(/Subject: =\?UTF-8\?B\?(.+)\?=/)[1];
  assert.equal(Buffer.from(encodedSubject, "base64").toString(), "送你一张照片");
  assert.deepEqual([...mime.matchAll(/Content-Type: ([^;\r]+)/g)].map(match => match[1]), [
    "multipart/mixed", "multipart/alternative", "text/plain", "multipart/related", "text/html", "image/jpeg", "image/jpeg",
  ]);
  const parts = [...mime.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]+?)\r\n--/g)].map(([, data]) => {
    assert.ok(data.split("\r\n").every(line => line.length <= 76));
    return Buffer.from(data, "base64");
  });
  const text = parts[0].toString();
  const html = parts[1].toString();
  for (const version of [text, html]) {
    assert.ok(version.includes(photo.title) && version.includes(photo.question) && version.includes("停止"));
    assert.ok(!version.includes(photo.url));
  }
  assert.ok(text.includes(photo.note));
  assert.ok(html.includes("&lt;b&gt;飞鸟&lt;/b&gt; &amp; 海浪"));
  assert.ok(!html.includes('onload="evil()') && !html.includes("https://"));
  const cid = mime.match(/Content-ID: <(.+)>/)[1];
  assert.ok(html.includes(`src="cid:${cid}"`));
  assert.deepEqual(parts[2], preview);
  assert.deepEqual(parts[3], attachment);
  assert.equal(mime.match(/Content-Disposition: attachment/g).length, 1);
  assert.ok(mime.includes('filename="Ethan-Blue-Sea.jpg"'));
  assert.ok(buildMessage({ ...gift, photo: { id: "a", title: "海" } }).toString().match(/filename="Ethan-[a-f0-9]+.jpg"/));
});

function simulate(...responses) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, fetchImpl };
}

const token = () => Response.json({ access_token: "test-access" });

test("refresh first, then submit Gmail API base64url only to the fixed endpoint with bounded requests", async () => {
  const { calls, fetchImpl } = simulate(token(), Response.json({ id: "sample-receipt" }));
  assert.equal(await sendGift({ ...gift, env, fetchImpl }), "accepted");
  assert.equal(calls.length, 2);
  for (const { options } of calls) {
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  assert.equal(calls[0].options.body.get("refresh_token"), env.GMAIL_REFRESH_TOKEN);
  assert.equal(calls[1].url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
  assert.equal(calls[1].options.headers.Authorization, "Bearer test-access");
  const { raw } = JSON.parse(calls[1].options.body);
  assert.match(raw, /^[a-zA-Z0-9_-]+$/);
  const mail = Buffer.from(raw, "base64url").toString();
  assert.ok(mail.startsWith("From: Ethan ") && !mail.includes("test-access"));
});

test("missing or revoked credentials never reach the submit endpoint", async () => {
  const empty = simulate();
  assert.equal(await sendGift({ ...gift, env: {}, fetchImpl: empty.fetchImpl }), "unauthorized");
  assert.equal(empty.calls.length, 0);
  for (const [reply, expected] of [
    [Response.json({ error: "invalid_grant" }, { status: 400 }), "unauthorized"],
    [new Response(null, { status: 401 }), "unauthorized"],
    [new Error("network timeout"), "failed"],
    [Response.json({ access_token: "bad\nvalue" }), "failed"],
  ]) {
    const { calls, fetchImpl } = simulate(reply);
    assert.equal(await sendGift({ ...gift, env, fetchImpl }), expected);
    assert.equal(calls.length, 1);
  }
});

test("rejections release a claim but unknown submission outcomes are never retried", async () => {
  for (const [reply, expected] of [
    [new Response(null, { status: 401 }), "unauthorized"],
    [new Response(null, { status: 429 }), "failed"],
    [new Response(null, { status: 400 }), "failed"],
    [new Response(null, { status: 408 }), "pending"],
    [new Response(null, { status: 502 }), "pending"],
    [new Response("unparseable"), "pending"],
    [Response.json({}), "pending"],
    [new Error("lost reply"), "pending"],
  ]) {
    const { calls, fetchImpl } = simulate(token(), reply);
    assert.equal(await sendGift({ ...gift, env, fetchImpl }), expected);
    assert.equal(calls.length, 2);
  }
});
