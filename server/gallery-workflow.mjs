const actions = "https://api.github.com/repos/laurenzhong/Gallery-site/actions";
const states = new Set(["queued", "pending", "waiting", "requested", "in_progress", "success",
  "failure", "cancelled", "timed_out", "action_required", "skipped", "neutral", "stale", "startup_failure"]);

function iso(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
}
function status(item) {
  const value = item?.status === "completed" ? item.conclusion : item?.status;
  return {
    state: states.has(value) ? value : "unknown",
    started: iso(item?.started_at ?? item?.run_started_at),
    ended: iso(item?.completed_at ?? (item?.status === "completed" ? item.updated_at : undefined)),
  };
}

// Never forward request fields, URLs, logs, titles, commit metadata or identities.
// Workflow failure alone does not tell us which step failed.
export async function readWorkflow(token, request = fetch) {
  async function github(path) {
    const result = await request(actions + path, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(4500),
      headers: {
        Accept: "application/vnd.github+json", "User-Agent": "queenstown-release-status",
        "X-GitHub-Api-Version": "2022-11-28", ...(token ? { Authorization: "Bearer " + token } : {}),
      },
    });
    if (!result.ok) throw new Error("Status unavailable");
    return result.json();
  }
  const { workflow_runs: runs } = await github("/workflows/publish-gallery-images.yml/runs?branch=master&per_page=12");
  if (!Array.isArray(runs)) throw new Error("Status unavailable");
  const latest = runs[0];
  if (!latest) return { empty: true };
  const cms = runs.find(item => item.display_title === "Gallery images / sanity");
  // A more recent periodic check should not obscure a pending CMS deployment.
  const selected = [latest, ...(cms && cms.id !== latest.id ? [cms] : [])];
  const data = await Promise.all(selected.map(async run => {
    const isCMS = run.display_title === "Gallery images / sanity";
    const entry = { ...status(run), cms: isCMS, created: iso(run.created_at) };
    if (!Number.isSafeInteger(run.id) || run.id < 1 || ["queued", "requested", "waiting", "pending", "skipped"].includes(entry.state)) return entry;
    try {
      const { jobs } = await github("/runs/" + run.id + "/jobs?filter=latest&per_page=10");
      const steps = jobs.find(job => job.name === "publish")?.steps ?? [];
      const step = name => steps.find(item => item.name === name);
      const build = step("Build published image variants");
      const upload = step("Verify and publish immutable images");
      const refresh = step("Refresh the site's image metadata");
      if (build || upload) entry.images = status(build && build.conclusion !== "success" ? build : upload);
      if (refresh) entry.refresh = status(refresh);
    } catch { /* Keep the known workflow state when step details aren't readable. */ }
    return entry;
  }));
  return { runs: data };
}
