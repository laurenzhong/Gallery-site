import { readWorkflow } from "../server/gallery-workflow.mjs";

let cached;
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const send = (code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); };
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { unavailable: true });
  }

  // Optional server-only fine-grained token: Gallery-site > Actions: read.
  // Never reuse the dispatcher's write-capable credential.
  const token = process.env.GALLERY_PUBLIC_WORKFLOW_STATUS === "1"
    ? process.env.GALLERY_ACTIONS_READ_TOKEN?.trim() : undefined;
  try {
    if (!cached || cached.private !== !!token || Date.now() >= cached.until) {
      const task = readWorkflow(token);
      cached = { private: !!token, until: Date.now() + 45000, task };
    }
    return send(200, await cached.task);
  } catch {
    return send(503, { unavailable: true });
  }
}
