import { useMemo, type ReactNode } from "react";
import type { ExploreRoom } from "../../lib/exploreRooms";
import type { Photo } from "../../data/photos";
import type { GalleryContent } from "../../lib/galleryContent";
import type { LightClockSettings, YearbookSettings } from "../../lib/galleryFeatures";
import { collectArchive } from "../../lib/yearArchive";
import snapshot from "../../data/yearArchive.json";
import { archiveFrames } from "./archiveFrames";
import type { Frame, OpenFrame } from "./catalog";
import "../previewShell.css";
import "./explore.css";

export type ExploreProps = {
  room: ExploreRoom;
  yearbook: YearbookSettings;
  clock: LightClockSettings;
  content: GalleryContent;
  viewerOpen: boolean;
  onOpen: (photo: Photo, selection: Photo[]) => void;
};

type ReaderProps = ExploreProps & {
  snapshotCovers?: string[];
  children: (view: { dated: Frame[]; onOpen: OpenFrame; viewerOpen: boolean }) => ReactNode;
};

export function Reader({ room, content, viewerOpen, onOpen, snapshotCovers, children }: ReaderProps) {
  const dated = useMemo(() => {
    // Both readers can start with the published archive snapshot.
    const index = content.archive?.index ?? (content.source === "cms"
      ? collectArchive(false, content.photos) : collectArchive(false, undefined, snapshot));
    const frames = archiveFrames(index.frames, content.storyCoverIds ?? snapshotCovers);
    return frames.filter(frame => frame.at && (room !== "light-clock" || !frame.at.endsWith("T00:00:00")));
  }, [content.archive, content.photos, content.source, content.storyCoverIds, room, snapshotCovers]);
  const openFrame: OpenFrame = (frame, selection) => {
    onOpen(frame.photo, selection.map(item => item.photo));
  };
  return (
    <div className="explore-room" data-room={room} lang="zh-CN">
      {!dated.length ? <p className="reader-status">暂无记录拍摄时间的照片。</p>
        : <>
          {content.error && <p role="status">照片库暂时无法连接，当前显示最近一次发布的归档。</p>}
          {children({ dated, onOpen: openFrame, viewerOpen })}
        </>}
    </div>
  );
}
