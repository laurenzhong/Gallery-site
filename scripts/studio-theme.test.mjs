import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildTheme } from "@sanity/ui/theme";
import { studioThemePlugin } from "./studio-theme.ts";

test("Studio precomputes the default light and dark palettes without changing custom themes", async () => {
  const url = import.meta.resolve("@sanity/ui/theme");
  const source = readFileSync(fileURLToPath(url), "utf8");
  const optimized = studioThemePlugin.transform(source, fileURLToPath(url));
  assert.ok(optimized, "Review the default theme optimization after upgrading Sanity UI");
  assert.equal(studioThemePlugin.transform(source, "other/theme.mjs"), null);
  assert.equal(studioThemePlugin.transform("export const changed = true", fileURLToPath(url)), null);

  const testUrl = url + "?precompiled";
  const hook = registerHooks({
    load(id, context, next) {
      return id === testUrl
        ? { source: optimized.code, format: "module", shortCircuit: true }
        : next(id, context);
    },
  });
  try {
    const { buildTheme: buildStudioTheme } = await import(testUrl);
    const original = buildTheme();
    const theme = buildStudioTheme();
    assert.deepEqual(theme, original);
    assert.notEqual(theme.v2.color.dark.default, buildStudioTheme().v2.color.dark.default);
    const custom = { color: { base: { default: { bg: ["blue/50", "blue/950"] } } } };
    const customized = buildTheme(custom);
    assert.notEqual(customized.v2.color.light.default.bg, original.v2.color.light.default.bg);
    assert.deepEqual(buildStudioTheme(custom), customized);
  } finally {
    hook.deregister();
  }
});
