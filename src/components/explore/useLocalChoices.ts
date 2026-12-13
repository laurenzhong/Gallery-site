import { useEffect, useMemo, useState } from "react";

// The browser fires storage events in other tabs only. Keep the lightbox
// and its underlying grid in sync also when storage is unavailable.
const updates = new EventTarget();
const memory = new Map<string, unknown>();

// Re-read on history restore
// so a page resumed from the back/forward cache sees the latest changes.
function read<T>(key: string, initial: T): T {
  if (memory.has(key)) return memory.get(key) as T;
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && typeof value === "object" && Array.isArray(value) === Array.isArray(initial) ? value : initial;
  } catch {
    return initial;
  }
}

export function useLocalChoices<T>(key: string, initial: T) {
  const [fallback] = useState(initial);
  const [value, setValue] = useState(() => read(key, initial));
  const [temporary, setTemporary] = useState(() => memory.has(key));
  useEffect(() => {
    const receive = (event: Event) => {
      const { next, temporary } = (event as CustomEvent<{ next: T; temporary: boolean }>).detail;
      setValue(next);
      setTemporary(temporary);
    };
    updates.addEventListener(key, receive);
    return () => updates.removeEventListener(key, receive);
  }, [key]);
  useEffect(() => {
    if (temporary) return;
    function refresh(event: StorageEvent | PageTransitionEvent) {
      if (("key" in event && (!event.key || event.key === key)) || ("persisted" in event && event.persisted)) {
        setValue(read(key, fallback));
      }
    }
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [key, fallback, temporary]);
  function save(next: T) {
    let temporary = false;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      memory.delete(key);
    } catch {
      temporary = true;
      memory.set(key, next);
    }
    updates.dispatchEvent(new CustomEvent(key, { detail: { next, temporary } }));
  }
  return [value, save, temporary] as const;
}

export function useMarks(key: "qt.saved" | "qt.picks") {
  const [ids, save, temporary] = useLocalChoices<string[]>(key, []);
  const marks = useMemo(() => new Set(ids), [ids]);
  function toggle(hash: string) {
    save(marks.has(hash) ? ids.filter(id => id !== hash) : [...ids, hash]);
  }
  return { marks, toggle, temporary };
}
