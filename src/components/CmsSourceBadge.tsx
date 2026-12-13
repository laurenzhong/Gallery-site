import type { GalleryContent } from "../lib/galleryContent";

type CmsSourceBadgeProps = {
  content: GalleryContent;
};

export function CmsSourceBadge({ content }: CmsSourceBadgeProps) {
  if (!import.meta.env.DEV || content.isLoading) {
    return null;
  }

  const { source, photos, error } = content;
  const count = photos.length;
  const stateClass = error ? "is-error" : `is-${source}`;

  return (
    <div className="cms-source-badge" data-state={stateClass} role="status" aria-live="polite">
      <span className="cms-source-badge__dot" aria-hidden="true" />
      <span className="cms-source-badge__label">
        CMS: <strong>{source}</strong>
      </span>
      <span className="cms-source-badge__count">{count} photos</span>
      {error && <span className="cms-source-badge__hint">error: {error}</span>}
    </div>
  );
}
