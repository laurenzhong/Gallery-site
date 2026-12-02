import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [modulePath = "dist-ssr/archive.mjs", capturedJournal] = process.argv.slice(2);
const { readingMarkup, storyDocument } = await import(pathToFileURL(resolve(modulePath)).href);
function photo(id) {
  return { id, title: id, filename: id + ".JPG", src: "https://cdn.sanity.io/images/project/production/" + id + "-900x600.jpg",
    width: 900, height: 600, category: "Sea", camera: "Test camera" };
}
const block = text => ({ _type: "block", _key: "b", style: "normal", children: [{ _type: "span", _key: "t", text }] });
const story = (id, slug, cover, related) => ({
  id, title: "Article " + id, slug, excerpt: "Lead " + id, coverPhoto: { id: cover },
  relatedPhotos: related.map(id => ({ id })), body: [block("Paragraph " + id)],
});
const docs = {
  photos: ["Frame_A", "Frame_B", "Frame_C"].map(photo),
  stories: [
    story("one", "first", "Frame_A", []),
    story("two", "second", "Frame_A", ["Frame_B", "Frame_A", "Frame_B"]),
    story("three", undefined, "Frame_B", []),
    story("four", "unrelated", "Frame_C", []),
  ],
  siteSettings: { siteTitle: "Test magazine", aboutBio: [block("Footer")] },
  homepageLayout: { landscapePhotoIds: ["Frame_A", "Frame_B", "Frame_C"] }, photobalconyLayout: null,
};
docs.stories[1].body.push({ _type: "image", _key: "i", src: docs.photos[1].src, alt: "inline detail", width: 900, height: 600 });

const detail = storyDocument(docs, "second");
assert.equal(detail.markup, readingMarkup(docs, "second"));
assert.match(detail.markup, /inline detail/);
assert.match(detail.markup, /Related Photos/);
assert.equal(detail.state.slug, "second");
const { photos, photoMeta, photoStories, aboutData } = detail.state.content;
assert.deepEqual(photos.map(p => p.id), ["Frame_A", "Frame_B"]);
assert.deepEqual(Object.keys(photoMeta), ["Frame_A.JPG", "Frame_B.JPG"]);
assert.deepEqual(photoStories["Frame_A.JPG"].map(s => s.title), ["Article one", "Article two"]);
assert.equal(photoStories["Frame_B.JPG"][0].body[0], "Paragraph three");
assert.deepEqual(aboutData.bio, ["Footer"]);
assert.ok(!JSON.stringify(detail.state).includes("Frame_C"));
assert.ok(!JSON.stringify(detail.state).includes("Article four"));
for (const [alias, title] of [["FRAME_A.JPG", "Article one"], ["frame-a-a1b2c3", "Article one"], ["article-three", "Article three"]]) {
  assert.match(storyDocument(docs, alias).markup, new RegExp(title));
  assert.equal(storyDocument(docs, alias).markup, readingMarkup(docs, alias));
}
assert.equal(storyDocument(docs, "missing"), undefined);

const replacement = structuredClone(docs);
replacement.stories[1].title = "New title";
replacement.stories[1].coverPhoto = { id: "Frame_C" };
assert.match(storyDocument(replacement, "second").markup, /New title/);
assert.equal(storyDocument(replacement, "second").state.content.photos[0].id, "Frame_C");
replacement.stories.push(story("added", "new", "Frame_C", []));
assert.match(storyDocument(replacement, "new").markup, /Article added/);
replacement.homepageLayout.landscapePhotoIds = ["Frame_B"];
assert.equal(storyDocument(replacement, "new"), undefined);
replacement.stories = replacement.stories.filter(s => s.id !== "three");
assert.equal(storyDocument(replacement, "article-three"), undefined);
console.log("Passed rich text, lightbox stories, aliases, publication changes and missing routes");

if (capturedJournal) {
  const html = await readFile(capturedJournal, "utf8");
  const captured = JSON.parse(html.match(/window\.__readingDocument=([\s\S]*?)<\/script>/)[1]);
  let published = 0, unplaced = 0;
  for (const s of captured.stories) {
    const cover = captured.photos.find(photo => photo.id === s.coverPhoto?.id);
    if (!cover) continue;
    for (const slug of new Set([s.slug, cover.filename].filter(Boolean))) {
      const control = readingMarkup(captured, slug);
      const candidate = storyDocument(captured, slug);
      assert.equal(candidate?.markup, control, slug);
      if (candidate) published++;
      else unplaced++;
    }
  }
  console.log("Matched published HTML and unavailable routes", { published, unplaced });
}
