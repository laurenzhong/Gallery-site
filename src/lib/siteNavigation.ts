import type { MouseEvent } from "react";
import { contentPageKey, contentPages } from "./pageContentPages";

export const siteNavLinks: { label: string; href: string; section?: "exhibition" }[] = [
  { label: "Photography", href: contentPages.home.path },
  { label: "Exhibitions", href: "/exhibitions", section: "exhibition" },
  { label: "Photo archive", href: contentPages.archive.path },
  { label: "Map", href: contentPages.map.path },
  { label: "Balcony View", href: contentPages.photobalcony.path },
  { label: "Journal", href: contentPages.journal.path },
  { label: "About", href: contentPages.about.path },
];

export function returnToPreviousHomepage(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (contentPageKey(window.location.pathname) === "home" || contentPageKey(event.currentTarget.pathname) !== "home") return;
  const navigation = window.navigation;
  const currentEntry = navigation?.currentEntry;
  if (!navigation?.canGoBack || !currentEntry) return;
  const previous = navigation.entries()[currentEntry.index - 1];
  if (!previous?.url) return;
  const url = new URL(previous.url);
  if (url.origin !== window.location.origin || url.search || url.hash || contentPageKey(url.pathname) !== "home") return;
  event.preventDefault();
  // A history traversal lets the browser restore the existing document and scroll position.
  window.history.back();
}
