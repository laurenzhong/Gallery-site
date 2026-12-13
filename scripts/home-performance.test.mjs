import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { checkHomePerformance } from "./home-performance.mjs";

const asset = "abcd-6048x4032.jpg";
const base = `/assets/prints-v1/${asset}/`;
const data = Buffer.from("published preview");
const files = {
  [`assets/prints-v1/${asset}/160.webp`]: createHash("sha256").update(data).digest("hex"),
  [`assets/prints-v1/${asset}/1920.q75.avif`]: "available",
  [`assets/prints-v1/${asset}/1920.jpg`]: "available",
  [`assets/prints-v1/${asset}/960.avif`]: "available",
};
const config = {
  coverFrame: { image: data.toString("base64") }, mirror: { srcset: "hero.webp 1200w" },
  homeFormats: { [asset]: [960] }, printPreviews: { [asset]: data.toString("base64") },
};
const poster = `url(data:image/webp;base64,${data.toString("base64")})`;
const image = `<picture>
  <source type="image/avif" data-print-avif data-home-avif="${base}1920.q75.avif 1920w">
  <img data-home-src="${base}1400.jpg" data-home-slot="exhibition" sizes="100vw" data-home-srcset="${base}1920.jpg 1920w">
  <noscript><img src="${base}1400.jpg"></noscript>
</picture>`;
const html = `<link rel="preload" as="image" imagesrcset="hero.webp 1200w" imagesizes="100vw" fetchpriority="high">
  <script>window.__releaseHomepagePhotos=()=>{}</script>
  <style>
    .hero-image {background-image:${poster}}
    .featured-exhibition[data-print="${asset}"]{background-image:${poster}}
    .feature-card[data-print="${asset}"]{background:center/cover no-repeat ${poster}}
  </style>
  <main><img class="hero-image" data-entry-cover fetchpriority="high" srcset="hero.webp 1200w" sizes="100vw">
    <section id="photography">
      <a class="feature-card" data-print="${asset}">${image.replace('slot="exhibition"', 'slot="card"').replace("1920.q75.avif 1920w", "960.avif 960w")}</a>
      <a class="featured-exhibition" data-print="${asset}">${image}</a>
    </section>
  </main>`;
const check = page => checkHomePerformance(page, config, files);

test("the shipped homepage has responsive previews and no early requests from noscript", () => {
  const { errors, warnings, metrics } = check(html);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.equal(metrics.scheduled, 2);
  assert.equal(metrics.previews, 3);
  assert.deepEqual(check(html.replace(/<a class="featured-exhibition"[^]*?<\/a>/, "")).errors, []);
});

test("a missing or stale preview, duplicate slot or mismatched preload blocks a release", () => {
  for (const [from, to, problem] of [
    [".featured-exhibition[", ".wrong[", /exhibition: missing or incorrect/],
    [".feature-card[", ".wrong[", /card: missing or incorrect/],
    [`]{background-image:${poster}}`, "]{background-image:url(data:image/webp;base64,QQ==)}", /exhibition: missing or incorrect/],
    [`background-image:${poster}}`, "background-image:url(data:image/webp;base64,QQ==)}", /incorrect/],
    ['slot="exhibition"', 'slot="card"', /Duplicate/],
    ['imagesrcset="hero', 'imagesrcset="other', /preload/],
    ['imagesizes="100vw"', 'imagesizes="300vw"', /preload/],
    ["__releaseHomepagePhotos", "missing", /startup script/],
    ['960.avif 960w', '960.avif 1024w', /candidate/],
    ['id="photography"', 'id="removed"><script>window.__photographyEntry.sections=[{}]</script><div', /sections/],
    ["<img data-home", '<img src="extra.jpg" data-home', /outside/],
    ["data-home-avif", "srcset", /typed picture source/],
    ["1920.jpg 1920w", "1920.avif 1920w", /fallback/],
  ]) assert.match(check(html.replace(from, to)).errors.join("\n"), problem);
});

test("new Sanity images can use responsive origin delivery while the image job runs", () => {
  const origin = html.replaceAll(base, "/gallery-media/");
  assert.match(check(origin).errors.join("\n"), /previous release/);
  const result = check(origin.replaceAll(` data-print="${asset}"`, "").replace(/<source [^>]*>/g, ""));
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings.join("\n"), /origin delivery/);
});

test("only an explicit failure for this exhibition may omit its published preview", () => {
  const missing = html.replace(".featured-exhibition[", ".omitted[");
  const result = checkHomePerformance(missing, config, files, asset);
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings.join("\n"), /fetch failed/);
  assert.match(checkHomePerformance(missing, config, files, "another").errors.join("\n"), /incorrect/);
});

test("a newly selected archive cover can retain JPEG/WebP when one AVIF width is unavailable", () => {
  const archive = html.replace(/<source [^>]*>/g, "").replaceAll(`${base}1920.jpg 1920w`, `${base}480.webp 480w, ${base}1920.jpg 1920w`);
  const updated = { ...files, [`assets/prints-v1/${asset}/480.webp`]: "available" };
  const result = checkHomePerformance(archive, { ...config, homeFormats: {} }, updated);
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings.join("\n"), /incomplete AVIF/);
  const card = checkHomePerformance(html, config, { ...files, [`assets/prints-v1/${asset}/1200.q75.avif`]: "available" });
  assert.match(card.errors.join("\n"), /card: missing published AVIF/);
});

test("desktop and mobile preloads must both match the cover without overlapping", () => {
  const desktop = '<link rel="preload" as="image" media="(min-width: 960px)" type="image/jpeg" imagesrcset="wide.jpg 1600w" imagesizes="100vw" fetchpriority="high">';
  const mobile = 'media="(width < 960px)" type="image/webp"';
  const both = desktop + html.replace('as="image"', 'as="image" ' + mobile)
    .replace(/<img class="hero-image"[^>]+>/, '<picture><source media="(min-width: 960px)" type="image/jpeg" sizes="100vw" srcset="wide.jpg 1600w"><source type="image/webp" sizes="100vw" srcset="hero.webp 1200w">$&</picture>');
  assert.deepEqual(check(both).errors, []);
  for (const faulty of [both.replace(desktop, ""), both.replace(mobile, ""), both.replace('sizes="100vw"', 'sizes="300vw"')]) {
    assert.match(check(faulty).errors.join("\n"), /preload/);
  }
});

test("a local shell may lack Sanity configuration, but excess inline data is still caught", () => {
  assert.deepEqual(checkHomePerformance("<main></main>").errors, []);
  assert.match(checkHomePerformance(randomBytes(180000).toString("base64")).errors.join("\n"), /160 KB/);
});
