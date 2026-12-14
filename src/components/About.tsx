import { PortableText, type PortableTextComponents } from "@portabletext/react";
import { createContext, useContext } from "react";
import type { Photo } from "../data/photos";
import type { AboutData } from "../data/stories";
import { internalPageHref } from "../lib/pageContentPages";
import { photoPath } from "../lib/routes";
import { AboutSection } from "./PhotoStory";
import { PhotoGift } from "./PhotoGift";

type AboutPhotoLinks = {
  photos: Photo[];
  onOpen?: (photo: Photo) => void;
};

const PhotoLinks = createContext<AboutPhotoLinks>({ photos: [] });

const components: PortableTextComponents = {
  block: {
    normal: ({ children }) => <p className="story-about-line">{children}</p>,
  },
  marks: {
    link: ({ children, value }) => {
      const raw = typeof value?.href === "string" ? value.href.trim() : "";
      const href = internalPageHref(raw) ?? (/^(https?:\/\/|mailto:|tel:|#)/i.test(raw) ? raw : undefined);
      return href ? <a href={href}>{children}</a> : children;
    },
    photoLink: function PhotoLink({ children, value }) {
      const { photos, onOpen } = useContext(PhotoLinks);
      const photo = photos.find((photo) => photo.id === value?.photo?._ref);
      if (!photo) return children;
      return (
        <a href={photoPath(photo)} aria-haspopup={onOpen ? "dialog" : undefined}
          onClick={(event) => {
            if (!onOpen || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            onOpen(photo);
          }}>
          {children}
        </a>
      );
    },
  },
};

export function About({ aboutData, photos, onOpen }: AboutPhotoLinks & { aboutData: AboutData }) {
  const bioContent = aboutData.richBio?.length
    ? (
        <PhotoLinks value={{ photos, onOpen }}>
          <PortableText value={aboutData.richBio} components={components} />
        </PhotoLinks>
      )
    : undefined;

  return (
    <article className="story-page about-page">
      <AboutSection aboutData={aboutData} bioContent={bioContent} standalone>
        <PhotoGift />
      </AboutSection>
    </article>
  );
}
