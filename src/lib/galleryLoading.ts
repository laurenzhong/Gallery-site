import { createContext } from "react";

export const HomepagePhotoLoading = createContext<"document" | "interactive" | undefined>(undefined);
export const GalleryThumbnailsPaused = createContext<boolean | undefined>(undefined);
