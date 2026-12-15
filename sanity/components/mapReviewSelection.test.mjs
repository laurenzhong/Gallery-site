import assert from "node:assert/strict";
import test from "node:test";
import { adjustReview, chooseReviews, currentReviews, reviewPoint } from "./mapReviewSelection.ts";

const job = (id, n) => ({
  photoId: id, _rev: "rev" + n, runId: "run" + n, status: "complete",
  suggestion: { latitude: 30 + n, longitude: 115 + n },
});
const first = job("a", 1);
const second = job("b", 2);
const third = job("c", 3);
const initial = () => new Map([["a", first], ["b", second]]);

test("select all only checks completed rows already visible when clicked", () => {
  const tasks = initial();
  tasks.set("c", { ...third, status: "processing" });
  const checked = chooseReviews(new Map(), tasks, ["b", "c"]);
  tasks.set("c", third);
  assert.deepEqual(currentReviews(checked, tasks).map(x => x.review.photoId), ["b"]);
  assert.equal(chooseReviews(checked, tasks, [...tasks.keys()]).size, 3);
});

test("switching the preview preserves each adjusted point, restoring or ignoring affects just one", () => {
  const tasks = initial();
  const point = [27, 110];
  let checked = chooseReviews(new Map(), tasks, ["a", "b"]);
  checked = adjustReview(checked, second, { point });
  checked = chooseReviews(checked, tasks, ["b", "a"]);
  assert.deepEqual(currentReviews(checked, tasks).map(reviewPoint), [point, [31, 116]]);
  checked = adjustReview(checked, first, { point: [29, 112] });
  checked = adjustReview(checked, second);
  assert.deepEqual(currentReviews(checked, tasks).map(reviewPoint), [[32, 117], [29, 112]]);
  tasks.delete("b");
  assert.deepEqual(currentReviews(checked, tasks).map(reviewPoint), [[29, 112]]);
});

test("a replaced suggestion requires explicit selection and cannot inherit a prior point", () => {
  const tasks = initial();
  let checked = chooseReviews(new Map(), tasks, ["a", "b"]);
  checked = adjustReview(checked, first, { point: [29, 112] });
  tasks.set("a", job("a", 5));
  assert.deepEqual(currentReviews(checked, tasks).map(reviewPoint), [[32, 117]]);
  checked = chooseReviews(checked, tasks, ["a", "b"]);
  assert.equal(adjustReview(checked, first, { point: [30, 113] }), checked);
  assert.deepEqual(currentReviews(checked, tasks).map(reviewPoint), [[35, 120], [32, 117]]);
});
