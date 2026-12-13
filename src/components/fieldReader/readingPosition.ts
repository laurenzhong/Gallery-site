// Anchors are chapter tops measured below the pinned map. A long photograph
// must not advance the chapter before the next heading is in the reading area.
export function readingIndex(anchors: number[], scroll: number, visibleHeight: number) {
  const line = scroll + Math.min(160, Math.max(0, visibleHeight) / 3);
  return Math.max(0, anchors.findLastIndex(top => top <= line));
}
