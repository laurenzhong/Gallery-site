import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, sep, resolve } from "node:path";
import { tmpdir } from "node:os";
import handler from "../api/photography.mjs";
import {
  homePreviewSheet,
  previewRule,
} from "../server/home-preview-sheet.mjs";

test("the immutable sheet follows exactly the current set of published previews", async () => {
  const previews = { "one-900x600.jpg": "AQI=", "two-900x600.jpg": "AwQ=" };
  const sheet = homePreviewSheet(previews);
  assert.equal(
    sheet.source,
    Object.entries(previews)
      .map(([asset, bytes]) => previewRule(asset, bytes))
      .join(""),
  );
  assert.notEqual(
    sheet.fileName,
    homePreviewSheet({ ...previews, "two-900x600.jpg": "BQY=" }).fileName,
  );
  assert.equal(homePreviewSheet({}), undefined);
  const previous = process.cwd();
  const root = resolve(tmpdir());
  const dir = await mkdtemp(join(root, "queenstown-home-preview-"));
  const fetchBefore = globalThis.fetch;
  try {
    process.chdir(dir);
    await mkdir("dist");
    await mkdir("dist-ssr");
    await writeFile(
      "dist-ssr/photography.html",
      "<html><head></head><body><div><!--photography-cover--></div></body></html>",
    );
    const base = "https://example.org/";
    await writeFile(
      "dist/photography-entry.json",
      JSON.stringify({
        assetBase: base,
        queryUrl: base,
        candidates: [],
        fallback: "",
        fonts: "",
        printPreviews: previews,
        previewSheet: "/" + sheet.fileName,
        homeFormats: { "one-900x600.jpg": [480], "two-900x600.jpg": [480] },
      }),
    );
    async function render(visible) {
      globalThis.fetch = async () =>
        Response.json({
          result: {
            hero: { src: base + "cover.jpg", width: 800, height: 600 },
            printSections: [{ assets: visible.map((asset) => base + asset) }],
          },
        });
      let body;
      await handler(
        {},
        {
          setHeader() {},
          status() {
            return this;
          },
          send(value) {
            body = value;
          },
        },
      );
      return body;
    }
    const assets = Object.keys(previews);
    const original = await render(assets.toReversed());
    assert.ok(
      original.includes(
        '<link rel="stylesheet" href="/' + sheet.fileName + '"></body>',
      ),
    );
    assert.ok(
      original.includes('rel="preload" as="image" fetchpriority="high"'),
    );
    assert.ok(!original.includes("data:image/avif"));
    for (const visible of [
      [assets[0]],
      [assets[0], "new.jpg"],
      [...assets, "new.jpg"],
      [],
    ]) {
      const updated = await render(visible);
      assert.ok(!updated.includes(sheet.fileName));
      for (const asset of assets) {
        assert.equal(
          updated.includes(previewRule(asset, previews[asset])),
          visible.includes(asset),
        );
      }
    }
  } finally {
    globalThis.fetch = fetchBefore;
    process.chdir(previous);
    assert.ok(dir.startsWith(root + sep + "queenstown-home-preview-"));
    await rm(dir, { recursive: true, force: true });
  }
});
