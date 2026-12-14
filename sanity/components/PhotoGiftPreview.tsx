import { tryGetImageAsset } from "@sanity/asset-utils";
import { useEffect, useState } from "react";
import { useClient, useDataset, useProjectId } from "sanity";
import { giftPhotoFilter } from "../schemaTypes/photoGift";

// Only the public artwork is loaded. The signature stays on the server.
export function PhotoGiftPreview({ id }: { id: string }) {
  const client = useClient({ apiVersion: "2025-02-19" });
  const projectId = useProjectId();
  const dataset = useDataset();
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    const query = `*[_type == "photo" && _id == $id && ${giftPhotoFilter}][0].image.asset._ref`;
    client.fetch<string | null>(query, { id }, { perspective: "published", useCdn: false, signal: controller.signal })
      .then(ref => {
        if (controller.signal.aborted) return;
        const asset = ref && tryGetImageAsset(ref, { projectId, dataset });
        setSrc(asset ? asset.url + "?w=720&fit=max&auto=format" : null);
      })
      .catch(() => { if (!controller.signal.aborted) setSrc(null); });
    return () => controller.abort();
  }, [client, id, projectId, dataset]);

  if (!src) return <p role="status">{src === null ? "预览不可用，请检查照片的发布状态和图片格式。" : "正在读取照片…"}</p>;
  return (
    <figure style={{ margin: "16px auto 0", maxWidth: 340 }}>
      <div style={{ padding: "4.54545% 4.54545% 0", background: "#FBF9F3" }}>
        <img alt="赠送照片版式预览" src={src} onError={() => setSrc(null)} style={{ width: "100%", display: "block" }} />
        <svg aria-hidden="true" viewBox="0 0 1000 120" style={{ display: "block", width: "100%" }}>
          <text x="1000" y="60" textAnchor="end" dominantBaseline="central" textLength="150"
            lengthAdjust="spacingAndGlyphs" fontFamily="serif" fontStyle="italic" fontSize="56" fill="#222">Ethan</text>
        </svg>
      </div>
      <figcaption style={{ marginTop: 8, fontSize: 13, lineHeight: 1.5 }}>
        暖白边版式预览。此处用斜体字示意落款位置，正式附件由服务器合成签名。
      </figcaption>
    </figure>
  );
}
