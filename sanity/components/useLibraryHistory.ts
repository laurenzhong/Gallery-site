import { useState } from "react";
import type { LibraryChange, LibraryEntry } from "./libraryChanges";
import type { LibraryFilters, Orientation } from "./photoPageQuery";

export type SmartAlbum = {
  name: string; search: string; subjects: string[]; conditions: string[]; places: string[];
  orientation: Orientation | "all"; album: string; filters: LibraryFilters;
  sort: "createdAt" | "date" | "sortOrder";
};

function loadList<T>(key: string, persist: boolean): T[] {
  try {
    const value = JSON.parse((persist ? localStorage : sessionStorage).getItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

export function useLibraryHistory(scope: string) {
  const albumKey = "queenstown.favorites.v1." + scope;
  const logKey = "queenstown.actions.v1." + scope;
  const [albums, setAlbums] = useState(() => loadList<SmartAlbum>(albumKey, true));
  const [entries, setEntries] = useState(() => loadList<LibraryEntry>(logKey, false));
  const [storageWarning, setStorageWarning] = useState("");
  function saveAlbums(next: SmartAlbum[]) {
    setAlbums(next);
    try { localStorage.setItem(albumKey, JSON.stringify(next)); }
    catch { setStorageWarning("浏览器未能保存智能相册，离开照片库后可能丢失。"); }
  }
  function record(label: string, changes: LibraryChange[], count = changes.length,
    undo?: { entry: LibraryEntry; restored: string[] }) {
    if (!count) return;
    const previous = entries.map(entry => entry !== undo?.entry ? entry : {
      ...entry, changes: entry.changes.filter(change => !undo.restored.includes(change.id)),
    });
    const next = [{ label, changes, count, timestamp: Date.now() }, ...previous].slice(0, 20);
    setEntries(next);
    try { sessionStorage.setItem(logKey, JSON.stringify(next)); }
    catch { setStorageWarning("浏览器未能保存记录。本次更改可在离开照片库前撤销。"); }
  }
  return { albums, saveAlbums, entries, record, storageWarning };
}
