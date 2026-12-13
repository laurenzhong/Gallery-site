import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { checkSanityStatus, sanityStatusUrl } from "./sanity-status.mjs";

const projectRoot = path.resolve(import.meta.dirname, "..");
const execFileAsync = promisify(execFile);

async function loadEnvFile(filename) {
  const filePath = path.join(projectRoot, filename);

  try {
    const content = await readFile(filePath, "utf8");

    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;

      const separator = line.indexOf("=");
      if (separator === -1) continue;

      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();

      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

async function loadEnv() {
  await loadEnvFile(".env.local");
  await loadEnvFile(".env");
}

function getConfig() {
  const projectId = process.env.VITE_SANITY_PROJECT_ID ?? process.env.SANITY_STUDIO_PROJECT_ID;
  const dataset = process.env.VITE_SANITY_DATASET ?? process.env.SANITY_STUDIO_DATASET ?? "production";
  const token = process.env.SANITY_WRITE_TOKEN ?? process.env.SANITY_AUTH_TOKEN;

  return { projectId, dataset, token, mode: process.env.VITE_PAGE_CONTENT_MODE };
}

function isMissingProjectId(projectId) {
  return !projectId || projectId === "your_sanity_project_id" || projectId === "yourprojectid";
}

async function fetchStatusCounts({ url, token }) {
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`Sanity status query failed: ${response.status} ${await response.text()}`);
  }

  const payload = await response.json();
  return payload.result;
}

async function fetchStatusCountsWithPowerShell({ url, token }) {
  const command = [
    "$headers = @{}",
    "if ($env:SANITY_STATUS_TOKEN) { $headers.Authorization = \"Bearer $env:SANITY_STATUS_TOKEN\" }",
    "$response = Invoke-WebRequest -UseBasicParsing -Uri $env:SANITY_STATUS_URL -Headers $headers -TimeoutSec 20",
    "$response.Content",
  ].join("; ");

  const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-Command", command], {
    env: {
      ...process.env,
      SANITY_STATUS_URL: url.toString(),
      SANITY_STATUS_TOKEN: token ?? "",
    },
    timeout: 25000,
  });
  const payload = JSON.parse(stdout);
  return payload.result;
}

async function getStatusCounts(config) {
  try {
    return await fetchStatusCounts(config);
  } catch (error) {
    if (process.platform !== "win32") {
      throw new Error(`Sanity status unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }

    console.log("Node fetch failed; retrying with Windows web request...");
    try {
      return await fetchStatusCountsWithPowerShell(config);
    } catch (fallbackError) {
      throw new Error(
        `Sanity status unavailable after both HTTP clients: ${
          fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
        }`,
      );
    }
  }
}

async function main() {
  await loadEnv();

  const config = getConfig();
  const { projectId, dataset, token } = config;

  console.log("Sanity CMS status");
  console.log(`Dataset: ${dataset}`);
  console.log(`Project ID: ${isMissingProjectId(projectId) ? "not configured" : projectId}`);
  console.log(`Write token: ${token ? "configured" : "not configured"}`);

  if (isMissingProjectId(projectId)) {
    console.log("Status: not configured");
    console.log("Add SANITY_STUDIO_PROJECT_ID and VITE_SANITY_PROJECT_ID to .env.local before remote checks.");
    process.exitCode = 1;
    return;
  }

  const result = await getStatusCounts({ url: sanityStatusUrl(config), token });
  const { counts, issues, warnings } = checkSanityStatus(result, config);

  console.log("Remote counts:");
  console.log(JSON.stringify(counts, null, 2));
  for (const warning of warnings) console.warn(`Warning: ${warning}`);

  if (issues.length > 0) {
    process.exitCode = 1;
    console.log("Status: connected, but content needs attention.");
    for (const issue of issues) {
      console.log(`- ${issue}`);
    }
    return;
  }

  console.log("Status: ready");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
