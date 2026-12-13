import { useEffect, useRef, useState, type RefObject } from "react";
import { Button, Flex, Select, Text } from "@sanity/ui";
import { useClient } from "sanity";
import { useRouter } from "sanity/router";
import { textPaths } from "./previewMatch";

const devices = [
  [0, 0, "自适应"],
  [390, 844, "iPhone · 390"],
  [820, 1180, "iPad · 820"],
  [1440, 900, "桌面 · 1440"],
] as const;
type Target = { id: string; type: string; path?: string; label: string };
export function PreviewFrame({
  frame,
  href,
  title,
  id,
  type,
  doc,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  href: string;
  title: string;
  id: string;
  type: string;
  doc: unknown;
}) {
  const [device, set] = useState(0);
  const [edit, enable] = useState(false);
  const [targets, show] = useState<Target[]>([]);
  const [message, tell] = useState("");
  const [width, height] = devices[device];
  const holder = useRef<HTMLDivElement>(null);
  const [scale, zoom] = useState(1);
  const client = useClient({ apiVersion: "2025-02-19" });
  const router = useRouter();
  const origin = new URL(href).origin;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      zoom(width ? Math.min(1, entry.contentRect.width / width) : 1)
    );
    if (holder.current) observer.observe(holder.current);
    return () => observer.disconnect();
  }, [width]);
  useEffect(() => {
    const child = frame.current?.contentWindow;
    const send = () => child?.postMessage({ type: "studio:inspect", edit }, origin);
    const ac = new AbortController();
    const open = ({ id, type, path }: Target) =>
      router.navigateIntent("edit", { id, type, ...(path ? { path } : {}) });
    let seq = 0;
    const onMessage = async (e: MessageEvent) => {
      if (e.source !== child || e.origin !== origin) return;
      if (e.data?.type === "studio:inspect-ready") {
        send();
        return;
      }
      if (!edit || e.data?.type !== "studio:pick") return;
      const current = ++seq;
      const { hash, text } = e.data;
      show([]);
      tell("正在定位…");
      try {
        let candidates: Target[] = [];
        if (typeof hash === "string" && /^[a-f0-9]{40}$/.test(hash)) {
          const records = await client.fetch<{ id: string; title: string; album?: string }[]>(
            '*[_type=="photo" && image.asset->sha1hash==$hash]{"id":_id,title,"album":album->title}',
            { hash },
            { perspective: "drafts", signal: ac.signal }
          );
          candidates = records.map(p => ({
            id: p.id,
            type: "photo",
            label: [p.title, p.album, p.id.slice(-8)].filter(Boolean).join(" · "),
          }));
        } else if (typeof text === "string" && text.length <= 2000) {
          candidates = textPaths(doc, text).map(path => ({ id, type, path, label: path }));
        }
        if (ac.signal.aborted || current !== seq) return;
        if (candidates.length === 1) {
          tell("");
          open(candidates[0]);
        } else {
          show(candidates);
          tell(candidates.length ? "请选择匹配的记录" : "此处未匹配到可编辑字段。请点照片或当前文档中的原文。");
        }
      } catch {
        if (!ac.signal.aborted) tell("定位失败，请稍后再试。");
      }
    };
    window.addEventListener("message", onMessage);
    send();
    return () => {
      ac.abort();
      window.removeEventListener("message", onMessage);
    };
  }, [client, frame, origin, edit, doc, id, type, router, href]);
  return (
    <>
      <Flex padding={2} align="center" gap={2} wrap="wrap">
        <div>
          <Select aria-label="预览设备" value={device} onChange={e => set(+e.currentTarget.value)}>
            {devices.map(([, , label], i) => (
              <option key={label} value={i}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <Button
          text={edit ? "退出点选" : "点选编辑"}
          mode={edit ? "default" : "ghost"}
          tone="primary"
          aria-pressed={edit}
          onClick={() => {
            enable(!edit);
            show([]);
            tell("");
          }}
        />
        <Text size={1} muted>
          {message || (edit ? "点击图片或文字定位编辑" : "")}
        </Text>
        {targets.map(t => (
          <Button
            key={t.id + t.path}
            text={t.label}
            mode="ghost"
            onClick={() =>
              router.navigateIntent("edit", { id: t.id, type: t.type, ...(t.path ? { path: t.path } : {}) })
            }
          />
        ))}
      </Flex>
      <div ref={holder} style={{ flex: 1, minHeight: 0, overflow: "auto", background: "#8882" }}>
        <div
          style={{
            position: "relative",
            overflow: "hidden",
            width: width ? width * scale : "100%",
            height: height ? height * scale : "100%",
            margin: "0 auto",
          }}
        >
          <iframe
            key={href}
            ref={frame}
            src={href}
            title={title}
            referrerPolicy="origin"
            style={{
              border: 0,
              display: "block",
              width: width || "100%",
              height: height || "100%",
              transform: `scale(${width ? scale : 1})`,
              transformOrigin: "top left",
            }}
          />
        </div>
      </div>
    </>
  );
}
