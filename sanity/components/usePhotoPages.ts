import { useCallback, useEffect, useRef, useState } from "react";
import { photoPageSize, type PhotoCursor } from "./photoPageQuery";

export function useSearchTerm(input: string) {
  const [term, setTerm] = useState(input);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(input), 180);
    return () => clearTimeout(timer);
  }, [input]);
  return term;
}

export type PhotoPage<T> = { rows: T[]; total?: number };
type Loader<T> = (cursor: PhotoCursor | undefined, signal: AbortSignal) => Promise<PhotoPage<T>>;

export function usePhotoPages<T extends PhotoCursor>(load: Loader<T>) {
  const [rows, setRows] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const last = useRef<T | undefined>(undefined);
  const active = useRef<AbortController | undefined>(undefined);
  const requestedLoader = useRef(load);

  const request = useCallback(async (append: boolean) => {
    if (append && (active.current || !last.current)) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    if (!append) {
      requestedLoader.current = load;
      last.current = undefined;
      setRows([]);
      setTotal(0);
      setMore(false);
    }
    setLoading(true);
    setError("");
    try {
      const page = await load(append ? last.current : undefined, controller.signal);
      if (controller.signal.aborted) return;
      if (page.total !== undefined) setTotal(page.total);
      last.current = page.rows.at(-1);
      setMore(page.rows.length === photoPageSize);
      setRows(previous => {
        if (!append) return page.rows;
        const seen = new Set(previous.map(row => row._id));
        return [...previous, ...page.rows.filter(row => !seen.has(row._id))];
      });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "无法读取照片，请重试。");
    } finally {
      if (!controller.signal.aborted) { active.current = undefined; setLoading(false); }
    }
  }, [load]);
  useEffect(() => {
    void request(false);
    return () => active.current?.abort();
  }, [request]);
  const changing = requestedLoader.current !== load;
  return { rows: changing ? [] : rows, setRows, total: changing ? 0 : total, setTotal,
    more: !changing && more && rows.length < total, loading: loading || changing, error: changing ? "" : error,
    next: () => request(true), reload: () => request(false), retry: () => request(Boolean(last.current)) };
}
