import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";

test("muted uploads remove the AAC track and location metadata without re-encoding the video", async t => {
  const require = createRequire(import.meta.url);
  const createCore = require("@ffmpeg/core");
  const wasmBinary = await readFile(require.resolve("@ffmpeg/core/wasm"));
  const old = globalThis.self;
  globalThis.self = { location: { href: "file:///ffmpeg-core.js" } };
  t.after(() => { globalThis.self = old; });
  const core = await createCore({ wasmBinary });
  function encode(...args) {
    core.reset();
    core.exec("-v", "error", ...args);
    return core.ret;
  }
  function probe(name) {
    core.reset();
    core.ffprobe("-v", "error", "-show_entries", "stream=codec_type,codec_name:format_tags=location",
      "-of", "json", "-o", name + ".json", name);
    return JSON.parse(core.FS.readFile(name + ".json", { encoding: "utf8" }));
  }
  // Exercise the real WASM codec in memory. Only the browser worker facade is stubbed.
  class FFmpeg {
    async load() { this.loaded = true; }
    async writeFile(name, data) { core.FS.writeFile(name, data); }
    async readFile(name) { return core.FS.readFile(name); }
    async exec(args) { return encode(...args); }
    terminate() {}
  }
  const result = await build({
    entryPoints: ["sanity/components/liveVideo.ts"], bundle: true, write: false, format: "cjs",
    platform: "node", external: ["@ffmpeg/*"],
  });
  const module = { exports: {} };
  Function("module", "exports", "require", result.outputFiles[0].text)(
    module, module.exports, name => name === "@ffmpeg/ffmpeg" ? { FFmpeg } : {},
  );
  assert.equal(encode("-f", "lavfi", "-i", "color=c=red:s=128x96:r=8", "-f", "lavfi", "-i",
    "sine=frequency=440:sample_rate=44100", "-t", "0.5", "-c:v", "libx264", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-metadata", "location=+48.123+010.246/", "source.mp4"), 0);
  const source = probe("source.mp4");
  assert.ok(source.format.tags.location);
  assert.deepEqual(source.streams.map(s => s.codec_name), ["h264", "aac"]);
  const clip = new File([core.FS.readFile("source.mp4")], "fixture.mp4", { type: "video/mp4" });
  const silent = await module.exports.removeLiveAudio(clip, new AbortController().signal);
  core.FS.writeFile("output.mp4", new Uint8Array(await silent.arrayBuffer()));
  const output = probe("output.mp4");
  assert.equal(output.format.tags?.location, undefined);
  assert.deepEqual(output.streams.map(s => s.codec_name), ["h264"]);
  for (const name of ["source", "output"]) {
    assert.equal(encode("-i", name + ".mp4", "-map", "0:v:0", "-c:v", "copy", "-f", "h264", name + ".h264"), 0);
  }
  assert.deepEqual(core.FS.readFile("output.h264"), core.FS.readFile("source.h264"));
});
