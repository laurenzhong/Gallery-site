import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { checkRouteBudgets } from "./route-budgets.mjs";

const paths = [
  "/journal", "/map", "/field-notes", "/map/route", "/archive",
  "/yearbook", "/light-clock", "/exhibitions", "/exhibition", "/photobalcony",
];

// In-memory Vite output. No image release, CMS, network or working dist required.
function fixture(t) {
  const root = "dist";
  const preload = {
    shell: ["assets/main.js", "assets/common.css"],
    routes: Object.fromEntries(paths.map(path => [path, ["assets/shared.js"]])),
    prints: ["assets/optional.js", "assets/optional.css"],
    printChunks: ["assets/optional.js"],
  };
  const files = new Map([...preload.shell, ...preload.prints, "assets/shared.js"].map(file =>
    [file, Buffer.from("/* " + file + " */")]));
  t.mock.method(fs, "readFile", async path => {
    if (path === join(root, ".vite/route-preloads.json")) return JSON.stringify(preload);
    const body = files.get(path.slice(root.length + 1).replaceAll("\\", "/"));
    if (!body) throw Object.assign(new Error("Missing asset"), { code: "ENOENT" });
    return body;
  });
  return { preload, files, check: () => checkRouteBudgets(root) };
}

test("route budgets count individual compressed files once per path without an image release", async t => {
  const { preload, files, check } = fixture(t);
  preload.routes["/map"].push("assets/shared.js");
  const { metrics, errors, warnings } = await check();
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(metrics.shell.jsGzipBytes, gzipSync(files.get("assets/main.js")).length);
  assert.equal(metrics.shell.cssGzipBytes, gzipSync(files.get("assets/common.css")).length);
  assert.equal(metrics.routes["/map"].files, 1);
  assert.equal(metrics.routes["/archive"].jsGzipBytes, gzipSync(files.get("assets/shared.js")).length);
  assert.equal(metrics.archivePrints.files, 2);
});

test("the exhibitions menu loads the same reader as direct show links", async t => {
  const { preload, check } = fixture(t);
  preload.routes["/exhibitions"] = ["assets/main.js"];
  const { errors } = await check();
  assert.match(errors.join("\n"), /same reader assets/);
});

test("a shell regression and route-specific CSS overflow are reported independently", async t => {
  const { preload, files, check } = fixture(t);
  files.set("assets/main.js", randomBytes(200_000));
  files.set("assets/page.css", randomBytes(30_000));
  preload.routes["/yearbook"].push("assets/page.css");
  const { errors } = await check();
  assert.equal(errors.length, 2);
  assert.match(errors.join("\n"), /shell JS/);
  assert.match(errors.join("\n"), /\/yearbook CSS/);
});

test("archive detects optional source merged into either a public or a default grid chunk", async t => {
  const { preload, check } = fixture(t);
  preload.printChunks.push("assets/main.js", "assets/shared.js");
  const { errors } = await check();
  assert.equal(errors.filter(message => message.includes("optional print views")).length, 2);
});

test("newly declared paths and approaching the limit warn without blocking", async t => {
  const { preload, files, check } = fixture(t);
  preload.routes["/new-page"] = ["assets/shared.js"];
  preload.routes["/shared-shell-only"] = [];
  files.set("assets/common.css", randomBytes(26_000));
  const { warnings, errors } = await check();
  assert.deepEqual(errors, []);
  assert.match(warnings.join("\n"), /\/new-page/);
  assert.match(warnings.join("\n"), /\/shared-shell-only/);
  assert.match(warnings.join("\n"), /shell CSS/);
});

test("missing routes, broken assets and invalid paths cannot silently lower totals", async t => {
  const { preload, check } = fixture(t);
  delete preload.routes["/journal"];
  preload.routes["/map"] = [];
  preload.routes["/field-notes"] = ["assets/missing.js", "assets/../private.js"];
  const { errors } = await check();
  assert.match(errors.join("\n"), /\/journal: missing/);
  assert.match(errors.join("\n"), /\/map: missing/);
  assert.match(errors.join("\n"), /missing\.js \(ENOENT\)/);
  assert.match(errors.join("\n"), /invalid route asset/);
});
