import { useCallback, useEffect, useRef, useState } from "react";
import type { SanityClient } from "sanity";
import { dismissMapSuggestion, requestMapSuggestion, watchMapSuggestions, type MapSuggestion } from "./mapSuggestionRequest.ts";

export function useMapSuggestions(client: SanityClient) {
  const [tasks, setTasks] = useState(new Map<string, MapSuggestion>());
  const [progress, setProgress] = useState("");
  const [note, setNote] = useState("");
  const [warning, setWarning] = useState("");
  const sessionRef = useRef<ReturnType<typeof watchMapSuggestions> | null>(null);
  const running = useRef<{ stop: boolean } | null>(null);
  const reload = useCallback(async () => { await sessionRef.current?.reload(); }, []);
  useEffect(() => {
    setTasks(previous => previous.size ? new Map() : previous);
    setProgress("");
    setNote("");
    setWarning("");
    const session = watchMapSuggestions(client, setTasks, setWarning);
    sessionRef.current = session;
    return () => {
      session.close();
      sessionRef.current = null;
      running.current = null;
    };
  }, [client]);
  async function dismiss(task: MapSuggestion) {
    const session = sessionRef.current;
    if (!session) return;
    try {
      await dismissMapSuggestion(client, task);
      if (sessionRef.current !== session) return;
      session.receive({ ...task, status: "dismissed" });
      setNote("已忽略这条建议，照片仍未定位。");
    } catch {
      if (sessionRef.current === session) {
        await session.reload();
        if (sessionRef.current === session) setWarning("建议已变化，请刷新后再试。");
      }
    }
  }
  async function generate(ids: string[], refresh: boolean) {
    const session = sessionRef.current;
    if (!session || !ids.length || running.current) return;
    const queue = [...new Set(ids)];
    if (!window.confirm(`为 ${queue.length} 张未定位照片生成位置建议？\n每张有时间和位置线索的照片会单独调用模型，可能产生费用。仅发送去除元数据的缩略图。建议经你确认后才保存到照片。`)) return;
    const batch = { stop: false };
    running.current = batch;
    setProgress("正在检查拍摄日期…");
    setNote("");
    let cursor = 0, complete = 0, unavailable = 0, errors = 0;
    let detail = "";
    const worker = async () => {
      while (!batch.stop && running.current === batch && cursor < queue.length) {
        const result = await requestMapSuggestion(client, queue[cursor++], { refresh, onTask: session.receive });
        if (running.current !== batch) return;
        if (result.status === "complete") complete++;
        else if (result.status === "unavailable") unavailable++;
        else errors++;
        if (result.status !== "complete" && result.reason) detail = result.reason;
        if (!complete && errors >= 4 && !unavailable) batch.stop = true;
        const status = `已处理 ${complete + unavailable + errors} / ${queue.length} 张，生成 ${complete} 条建议`;
        setProgress(batch.stop ? status + "，正在停止…" : status);
      }
    };
    await Promise.all([worker(), worker()]);
    if (running.current !== batch) return;
    running.current = null;
    setProgress("");
    setNote((batch.stop ? "已停止。" : "") + `生成 ${complete} 条建议，跳过 ${unavailable} 张，失败 ${errors} 张。` +
      (complete ? "可在「待确认」中勾选多张，分别保存各自的位置。" : detail));
    if (errors) void session.reload();
  }
  function stop() {
    if (!running.current) return;
    running.current.stop = true;
    setProgress("完成正在处理的照片后停止…");
  }
  return {
    tasks, progress, note, warning, reload, generate, dismiss, stop,
  };
}
