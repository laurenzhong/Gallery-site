import assert from "node:assert/strict";
import test from "node:test";
import { defaults, importSettings, pendingImport, restoreOptions, mapPreview } from "./importPolicy.ts";
import { uploadSettings } from "../../api/live-photo.mjs";
import { commandSettings, parseArgs } from "../../scripts/upload-photos.mjs";

test("command line import flags are independent and never imply location permission", () => {
  const args = ["--source", "./example", "--concurrency", "2"];
  assert.deepEqual(commandSettings(parseArgs(args), "batch"), {
    isHidden: true, aiEnabled: false, aiLocation: "none", importBatch: "batch",
  });
  for (const publish of [false, true]) for (const classify of [false, true]) {
    const options = parseArgs([...args, ...(publish ? ["--publish"] : []), ...(classify ? ["--classify"] : [])]);
    assert.deepEqual(commandSettings(options, "one"), {
      isHidden: !publish, aiEnabled: classify, aiLocation: "none", importBatch: "one",
    });
  }
});

test("a new or legacy session starts hidden, off the map, silent, and without AI", () => {
  for (const old of [undefined, {}, { isHidden: "false", aiEnabled: "yes", visibility: "broken", audio: 1 }]) {
    assert.deepEqual(restoreOptions(old), defaults);
  }
  const fields = importSettings(defaults, "batch-A", true, "private prompt");
  assert.deepEqual(fields, { isHidden: true, aiEnabled: false, aiLocation: "place", importBatch: "batch-A" });
  assert.equal(defaults.audio, false);
  assert.equal(defaults.visibility, "private");
});

test("only an opted-in batch queues AI and only precise map settings allow the specific spot", () => {
  const opted = { ...defaults, aiEnabled: true, aiLocation: "exact", isHidden: false, audio: true };
  assert.deepEqual(restoreOptions(opted), opted);
  assert.equal(importSettings(opted, "same", false, "earlier prompt").aiLocation, "place");
  assert.equal(importSettings(opted, "same", false, "earlier prompt").aiClassification.prompt, undefined);
  const allowed = importSettings({ ...opted, visibility: "exact" }, "same", true, "  prompt  ");
  assert.equal(allowed.aiLocation, "exact");
  assert.equal(allowed.aiClassification.status, "queued");
  assert.equal(allowed.aiClassification.prompt, "prompt");
  assert.equal(allowed.importBatch, "same");
});

test("reload recovers unfinished files and ignores confirmations and duplicates", () => {
  const rows = ["imported", "pending", "uploading", "error", "skipped", "complete"].map(status => ({ status }));
  rows.push({status: "error", documentId: "saved"});
  assert.deepEqual(rows.filter(pendingImport).map(item => item.status), ["pending", "uploading", "error"]);
});

test("map preview supports zero coordinates and never prints hidden coordinates", () => {
  assert.equal(mapPreview("private", 9.87654, 3.21098), "不在地图显示");
  assert.equal(mapPreview("approximate", 0, 3.21678), "近似区域 · 0.00, 3.22");
  assert.equal(mapPreview("exact", 0, 0), "精确位置 · 0.00000, 0.00000");
});

test("iPhone uploads require explicit public visibility and never opt in to AI", () => {
  const form = new FormData();
  assert.deepEqual(uploadSettings(form, "batch"), {
    importBatch: "batch", isHidden: true, aiEnabled: false, aiLocation: "none", geo: {visibility: "private"},
  });
  form.set("visibility", "public");
  assert.equal(uploadSettings(form, "batch").isHidden, false);
});
