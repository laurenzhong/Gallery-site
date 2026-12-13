// Hand-off only on the editor's explicit action. Keep the selection out of the URL.
const storageKey = "queenstown.library.selection.v1";
let liveSelection: string[] | undefined;

export function writeLibrarySelection(ids: string[]) {
  liveSelection = [...new Set(ids)];
  try { sessionStorage.setItem(storageKey, JSON.stringify(liveSelection)); } catch { /* In-memory hand-off. */ }
}

export function readLibrarySelection(): string[] {
  if (liveSelection) return liveSelection.slice();
  try {
    const ids = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(ids) ? ids.filter(id => typeof id === "string") : [];
  } catch { return []; }
}
