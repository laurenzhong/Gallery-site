import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareAtlasShell } from "./atlas-inline-styles.mjs";

const chart = '<link id="atlas-geography-preload" rel="preload" as="image" fetchpriority="high" href="/assets/chart.svg">';
const sheet = name => `<link rel="stylesheet" crossorigin href="/assets/${name}.css">`;
const script = '<script type="module" crossorigin src="/assets/app.js"></script>';
const moduleHint = '<link rel="modulepreload" crossorigin href="/assets/map.js">';
const otherHints = '<link rel="preload" as="fetch" href="/catalog"><link rel="preload" as="image" href="/cover.jpg">';

test("the atlas establishes its encoding and viewport before early network reads", () => {
  const meta = '<meta charset="UTF-8"><meta name="viewport" content="width=device-width">';
  const shell = "<head>" + script + meta + chart + "</head>";
  const result = prepareAtlasShell(shell, assert.fail, otherHints);
  assert.equal(result.html, "<head>" + meta + chart + otherHints + script + "</head>");
});

test("atlas styles paint in cascade order and remain discoverable to Vite without active stylesheet links", () => {
  const styles = {
    "/assets/shell.css": '@font-face{src:url("/assets/font.woff2")}',
    "/assets/map.css": ".pin{background:url(data:image/png;base64,abc);filter:url(#pin)}",
  };
  const motion = "<style>:root{--motion-switch:200ms}</style>";
  const shell = "<head>" + script + sheet("shell") + motion + moduleHint + sheet("map") + chart + otherHints + "</head>";
  const result = prepareAtlasShell(shell, href => styles[href]);
  assert.equal(result.chart, "/assets/chart.svg");
  assert.equal(result.html, "<head>" + chart + script +
    '<style>' + styles["/assets/shell.css"] + '</style><link disabled rel="stylesheet" crossorigin href="/assets/shell.css">' +
    motion + '<link rel="modulepreload" fetchpriority="low" crossorigin href="/assets/map.js">' +
    '<style>' + styles["/assets/map.css"] + '</style><link disabled rel="stylesheet" crossorigin href="/assets/map.css">' +
    otherHints + "</head>");
});

test("atlas leaves unsafe or document-relative CSS external and does not read remote links", () => {
  const remote = '<link rel="stylesheet" crossorigin href="https://static.example/map.css">';
  const shell = "<head>" + chart + sheet("map") + remote + "</head>";
  for (const css of ['.pin{background:url("../pin.png")}', "@import 'map.css';", '.pin{content:"</STYLE>"}']) {
    const result = prepareAtlasShell(shell, href => {
      assert.equal(href, "/assets/map.css");
      return css;
    });
    assert.equal(result.html, shell);
  }
});
