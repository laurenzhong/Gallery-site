import { build } from "esbuild";

await build({
  entryPoints: ["tools/site-check/safari.mjs"],
  outfile: "dist/site-check/safari.js",
  bundle: true,
  minify: true,
  target: "safari16.4",
  format: "esm",
  legalComments: "none",
});
