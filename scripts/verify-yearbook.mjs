import assert from "node:assert/strict";
import { describeYear } from "../src/components/explore/yearbookModel.ts";

const frame = (hash, date, story) => ({
  hash, at: date + "T08:30:00", story, photo: {}, palette: ["#123abc"], focal: "35mm",
});
const photos = [
  frame("only", "2026-02-02"),
  frame("later", "2026-01-17"),
  frame("second", "2026-01-03"),
  frame("cover", "2026-01-03", "story"),
];
const { pages, ...statistics } = describeYear(photos);
assert.deepEqual(pages.map(p => [p.month, p.main.hash, p.other?.hash, p.count]), [
  ["01", "cover", "later", 3],
  ["02", "only", undefined, 1],
]);

const custom = describeYear(photos, [
  { month: "2025-01", main: "later" },
  { month: "2026-01", main: "second", other: "cover" },
]);
const { pages: chosen, ...unchanged } = custom;
assert.deepEqual(unchanged, statistics);
assert.equal(chosen[0].main.hash, "second");
assert.equal(chosen[0].other.hash, "cover");
assert.deepEqual(chosen[1], pages[1]);

// Cross-month, missing, and duplicate references must not introduce extra frames.
assert.deepEqual(describeYear(photos, [
  { month: "2026-01", main: "only", other: "gone" },
  { month: "2026-02", main: "only", other: "only" },
]).pages, pages);
const [fallback] = describeYear(photos, [{ month: "2026-01", main: "second", other: "second" }]).pages;
assert.equal(fallback.main.hash, "second");
assert.equal(fallback.other.hash, "later");
assert.deepEqual(describeYear([], [{ month: "2026-01", main: "gone" }]).pages, []);
console.log("Yearbook selections passed: monthly overrides, fallback and unchanged statistics.");
