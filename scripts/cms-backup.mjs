import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const source = "zj2ik922/production";
const queryURL = "https://zj2ik922.api.sanity.io/v2025-02-19/data/query/production?perspective=raw";
const storageURL = "https://sg.storage.bunnycdn.com/queenstown-gallery-originals/cms-private/";
const types = [
  "photo", "album", "place", "category", "story", "mapRoute", "siteSettings", "siteCopy",
  "pageContent", "pageLayout", "homepageLayout", "photobalconyLayout", "exhibitionProgram",
  "yearbookSettings", "archiveSettings", "atlasSettings", "lightClockSettings",
  "gallerySnapshot", "sanity.imageAsset", "sanity.fileAsset",
];
const header = Buffer.from("QTCMS1");
const maxSize = 256 * 1024 * 1024;
const pageSize = 100;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// Check both the key length and the encoding before making a network request.
function keyBytes(secret) {
  const bytes = Buffer.from(secret || "", "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== secret) throw new Error("Invalid backup key");
  return bytes;
}

function validate(documents) {
  if (!Array.isArray(documents) || !documents.length) throw new Error("Empty backup");
  const restored = new Map();
  for (const doc of documents) {
    if (!doc || typeof doc._id !== "string" || !doc._id || !doc._rev || !types.includes(doc._type) ||
        doc._id.startsWith("versions.") || restored.has(doc._id)) throw new Error("Invalid or duplicate document");
    restored.set(doc._id, doc);
  }
  let references = 0, unresolvedWeak = 0, assets = 0, drafts = 0;
  function check(value, historical = false) {
    if (!value || typeof value !== "object") return;
    if ("_ref" in value) {
      references++;
      if (!restored.has(value._ref)) {
        if (!historical && !value._weak) throw new Error("Unresolved document reference");
        if (!restored.has("drafts." + value._ref)) unresolvedWeak++;
      }
    }
    for (const child of Object.values(value)) check(child, historical);
  }
  for (const doc of restored.values()) {
    if (doc._type.startsWith("sanity.")) assets++;
    if (doc._id.startsWith("drafts.")) drafts++;
    if (doc._type === "gallerySnapshot") {
      if (!doc._id.startsWith("drafts.") || !doc.sourceId || typeof doc.body !== "string") throw new Error("Invalid saved version");
      const fields = JSON.parse(doc.body);
      if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("Invalid version body");
      // A saved version can intentionally outlive old pages and photos.
      check({ _ref: doc.sourceId }, true);
      check(fields, true);
    }
    check(doc);
  }
  if (restored.size === assets) throw new Error("No content documents");
  return { documents: restored.size, assets, drafts, references, unresolvedWeak };
}

export function sealBackup(documents, secret) {
  const summary = validate(documents);
  const plaintext = Buffer.from(JSON.stringify({ source, createdAt: new Date().toISOString(), summary, documents }));
  if (plaintext.length > maxSize) throw new Error("Backup exceeds memory limit");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(secret), nonce);
  cipher.setAAD(header);
  const encrypted = Buffer.concat([cipher.update(gzipSync(plaintext)), cipher.final()]);
  return Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]);
}

// Reconstruct IDs and follow all references in memory. Never invoke a Sanity write API.
export function restoreBackup(bytes, secret) {
  const n = header.length;
  if (!bytes.subarray(0, n).equals(header) || bytes.length <= n + 28) throw new Error("Invalid backup format");
  const cipher = createDecipheriv("aes-256-gcm", keyBytes(secret), bytes.subarray(n, n + 12));
  cipher.setAAD(header);
  cipher.setAuthTag(bytes.subarray(n + 12, n + 28));
  const compressed = Buffer.concat([cipher.update(bytes.subarray(n + 28)), cipher.final()]);
  const snapshot = JSON.parse(gunzipSync(compressed, { maxOutputLength: maxSize }).toString("utf8"));
  if (snapshot.source !== source || JSON.stringify(snapshot.summary) !== JSON.stringify(validate(snapshot.documents))) {
    throw new Error("Backup verification failed");
  }
  return snapshot;
}

async function request(fetcher, url, options) {
  const response = await fetcher(url, { ...options, redirect: "error", signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error("Backup request failed");
  return response;
}

async function readDocuments(fetcher, token) {
  const filter = '_type in $types && !(_id in path("versions.**")) && (_type != "gallerySnapshot" || _id in path("drafts.**"))';
  async function read(query, params = {}) {
    const response = await request(fetcher, queryURL, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ query, params: {types, ...params} }),
    });
    const { result } = await response.json();
    if (!Array.isArray(result)) throw new Error("Invalid inventory");
    return result;
  }
  const documents = [];
  let after = "";
  while (true) {
    const page = await read(`*[${filter} && _id > $after] | order(_id asc)[0...${pageSize}]`, { after });
    documents.push(...page);
    if (page.length < pageSize) break;
    const next = page.at(-1)?._id;
    if (!next || next <= after) throw new Error("Inventory did not advance");
    after = next;
  }
  // Reject a torn snapshot if a document changed while pages were loading.
  const revisions = await read(`*[${filter}] | order(_id asc){_id, _rev}`);
  if (revisions.length !== documents.length ||
      revisions.some(({_id, _rev}, i) => _id !== documents[i]._id || _rev !== documents[i]._rev)) {
    throw new Error("Source changed during backup");
  }
  return documents;
}

export async function runBackup(env, fetcher = fetch) {
  const { CMS_BACKUP_ENABLED: enabled, CMS_BACKUP_KEY: key,
    CMS_BACKUP_READ_TOKEN: token, CMS_BACKUP_STORAGE_KEY: storage } = env;
  if (enabled !== "1" || !key || !storage || !token) return { skipped: true };
  keyBytes(key);
  const documents = await readDocuments(fetcher, token);
  const bytes = sealBackup(documents, key);
  const { summary } = restoreBackup(bytes, key);
  const url = storageURL + new Date().toISOString().slice(0,10) + "/" + randomUUID() + ".qtcms";
  const hash = digest(bytes);
  const headers = { AccessKey: storage };
  const upload = await request(fetcher, url, { method: "PUT", body: bytes,
    headers: { ...headers, "Content-Type": "application/octet-stream", Checksum: hash.toUpperCase() } });
  await upload.body?.cancel();
  const stored = await request(fetcher, url, { headers });
  if (digest(Buffer.from(await stored.arrayBuffer())) !== hash) throw new Error("Read-back mismatch");
  return summary;
}

async function main() {
  const [command, input, output, ...extra] = process.argv.slice(2);
  if (!command) return runBackup(process.env);
  if (!input || !["--verify", "--recover"].includes(command) || extra.length ||
      (command === "--recover") !== !!output) throw new Error("Invalid arguments");
  const snapshot = restoreBackup(await readFile(input), process.env.CMS_BACKUP_KEY);
  if (output) {
    const root = await realpath(path.resolve(import.meta.dirname, ".."));
    const folder = await realpath(path.dirname(path.resolve(output)));
    const relative = path.relative(root, folder);
    if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
      throw new Error("Plaintext output must be outside the project");
    }
    const ndjson = snapshot.documents.map(doc => JSON.stringify(doc)).join("\n") + "\n";
    await writeFile(path.join(folder, path.basename(output)), ndjson, { flag: "wx", mode: 0o600 });
  }
  return snapshot.summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const summary = await main();
    console.log(summary.skipped ? "CMS backup disabled or not configured" : JSON.stringify(summary));
  } catch {
    // Never print provider responses, paths, document content or secrets.
    console.error("CMS backup failed. Check credentials, source revisions, references, backup integrity and output location.");
    process.exitCode = 1;
  }
}
