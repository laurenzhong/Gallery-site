import { useCallback, useEffect, useRef, useState } from "react";
import type { SanityClient } from "sanity";
import { dismissMapSuggestion, readMapSuggestions, requestMapSuggestion, type MapSuggestion } from "./mapSuggestionRequest";

export function useMapSuggestions(client: SanityClient) {
  const [tasks, setTasks] = useState(new Map<string, MapSuggestion>());
  const [progress, setProgress] = useState("");
  const [note, setNote] = useState("");
  const [warning, setWarning] = useState("");
  const cancel = useRef(false);
  const version = useRef(0);
  const reload = useCallback(async () => {
    const token = ++version.current;
    try {
      const next = await readMapSuggestions(client);
      if (token !== version.current) return;
      setTasks(next);
      setWarning("");
    } catch {
      if (token === version.current) setWarning("建议暂时无法读取，仍可手动选点。");
    }
  }, [client]);
  useEffect(() => {
    cancel.current = false;
    void reload();
    return () => { cancel.current = true; };
  }, [reload]);
  useEffect(() => {
    if (progress || !Array.from(tasks.values()).some(task =>
      ["queued", "processing"].includes(task.status) && Date.now() - Date.parse(task._updatedAt) < 180_000)) return;
    const timer = window.setTimeout(() => void reload(), 5000);
    return () => window.clearTimeout(timer);
  }, [tasks, progress, reload]);
  async function dismiss(task: MapSuggestion) {
    try {
      await dismissMapSuggestion(client, task);
      await reload();
      setNote("已忽略这条建议，照片仍未定位。");
    } catch { setWarning("建议已变化，请刷新后再试。"); }
  }
  async function generate(ids: string[], refresh: boolean) {
    if (!ids.length || progress) return;
    if (!window.confirm(`为 ${ids.length} 张未定位照片生成位置建议？\n每张有时间和位置线索的照片会单独调用模型，可能产生费用。仅发送去除元数据的缩略图。建议经你确认后才保存到照片。`)) return;
    cancel.current = false;
    setProgress("正在检查拍摄日期…");
    setNote("");
    let complete = 0, unavailable = 0, errors = 0;
    let detail = "";
    for (let offset = 0; offset < ids.length && !cancel.current; offset += 2) {
      const results = await Promise.all(ids.slice(offset, offset + 2).map(id =>
        requestMapSuggestion(client, id, { refresh })));
      for (const result of results) {
        if (result.status === "complete") complete++;
        else if (result.status === "unavailable") unavailable++;
        else errors++;
        if (result.status !== "complete" && result.reason) detail = result.reason;
      }
      setProgress(`已处理 ${complete + unavailable + errors} / ${ids.length} 张，生成 ${complete} 条建议`);
      if (!complete && errors >= 4 && !unavailable) {
        cancel.current = true;
        break;
      }
      if (offset % 10 === 8) await reload();
    }
    await reload();
    setProgress("");
    setNote((cancel.current ? "已停止。" : "") + `新增 ${complete} 条建议，跳过 ${unavailable} 张，失败 ${errors} 张。` +
      (complete ? "在「待确认」中逐张核对。" : detail));
  }
  return {
    tasks, progress, note, warning, reload, generate, dismiss,
    stop: () => { cancel.current = true; setProgress("完成当前照片后停止…"); },
  };
}
