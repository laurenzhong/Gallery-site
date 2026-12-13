import { useEffect, useState } from "react";
import type { Photo } from "../data/photos";
import type { PhotoStory } from "../data/stories";
import { JournalSection } from "./PhotoStory";
import "./journal.css";

type JournalProps = {
  loading: boolean;
  failed?: boolean;
  onContentReady: (ready: boolean) => void;
  photos: Photo[];
  photoStories?: Record<string, PhotoStory[]>;
  initialFull?: boolean;
};

export function Journal({ photos, photoStories, loading, failed, onContentReady, initialFull }: JournalProps) {
  const [full, setFull] = useState(() => initialFull ?? new URLSearchParams(location.search).get("view") === "full");

  function switchView(next: boolean) {
    if (full === next) return;
    const url = new URL(location.href);
    if (next) url.searchParams.set("view", "full");
    else url.searchParams.delete("view");
    history.replaceState(history.state, "", url);
    setFull(next);
  }

  useEffect(() => {
    onContentReady(!loading);
    return () => onContentReady(false);
  }, [loading, onContentReady]);

  return (
    <article className="story-page journal-page">
      {failed ? <p role="status">Stories could not be loaded. <a href="/journal">Try again</a></p> :
        loading ? <div className="journal-loading" role="status"><span className="sr-only">Loading stories…</span></div> :
        <JournalSection
          photos={photos}
          photoStories={photoStories}
          showHeading={false}
          prioritizeLeadPhoto
          directory={!full}
          toolbar={count => (
            <div className="journal-toolbar">
              <span><span aria-hidden="true">FIELD NOTES　/　</span>{count} 篇手记</span>
              <div role="group" aria-label="手记浏览方式">
                <button type="button" aria-pressed={!full} onClick={() => switchView(false)}>
                  <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z" /></svg>
                  目录
                </button>
                <button type="button" aria-pressed={full} onClick={() => switchView(true)}>
                  <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M1 2h14M1 8h14M1 14h10" /></svg>
                  全文
                </button>
              </div>
            </div>
          )}
        />}
    </article>
  );
}
