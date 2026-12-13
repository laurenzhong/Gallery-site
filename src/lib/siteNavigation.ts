import { contentPages } from "./pageContentPages.ts";

export const siteNavLinks: { label: string; href: string; section?: "exhibition" }[] = [
  { label: "Photography", href: contentPages.home.path },
  { label: "Exhibitions", href: "/exhibitions", section: "exhibition" },
  { label: "Photo archive", href: contentPages.archive.path },
  { label: "Map", href: contentPages.map.path },
  { label: "Balcony View", href: contentPages.photobalcony.path },
  { label: "Journal", href: contentPages.journal.path },
  { label: "About", href: contentPages.about.path },
];

// Only public section URLs are interchangeable. Filters, anchors, story
// links, previews and the lightbox have their own history semantics.
function section(url: URL | Location | HTMLAnchorElement) {
  if (url.origin !== window.location.origin || url.search || url.hash) return;
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (path === "/photography") return "/";
  return siteNavLinks.find(link => link.href === path)?.href;
}

const visitKey = (path: string) => "gallery:visit:" + path;
const recentVisitMs = 30 * 60_000;

function rememberPage(event: PageTransitionEvent) {
  const path = section(window.location);
  const entry = window.navigation?.currentEntry;
  if (!path || !entry) return;
  try {
    // Even when the document cannot stay in memory, its history entry
    // can still restore a reading position. Never resume an error page.
    if ((event.persisted || window.scrollY) && !document.querySelector("main[data-content-error]")) {
      window.sessionStorage.setItem(visitKey(path), JSON.stringify({ id: entry.id, time: Date.now() }));
    } else {
      window.sessionStorage.removeItem(visitKey(path));
    }
  } catch { /* Storage may be disabled. */ }
}

function recentVisit(path: string) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(visitKey(path)) ?? "null");
    const age = Date.now() - saved?.time;
    if (age >= 0 && age < recentVisitMs) return saved.id;
  } catch {
    // Keep the original single-step homepage shortcut with storage blocked.
    return path === "/" ? "previous" : undefined;
  }
}

function revisitSection(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.target || link.hasAttribute("download")) return;
  const path = section(link);
  if (!path) return;
  link.closest<HTMLDetailsElement>("details.site-document-menu")?.removeAttribute("open");
  if (section(window.location) === path) {
    // A retry link in the page body must still be able to reload.
    if (link.closest(".site-header, .site-footer")) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    return;
  }

  const navigation = window.navigation;
  const current = navigation?.currentEntry;
  if (!current || !navigation.traverseTo) return;
  const entry = findSectionEntry(path, navigation.entries(), current.index);
  if (!entry) return;
  const href = link.href;
  const result = navigation.traverseTo(entry.key);
  event.preventDefault();
  void result.committed?.catch(error => {
    // A newer click can supersede this navigation. Don't override it.
    if (error.name !== "AbortError" && navigation.currentEntry === current) window.location.assign(href);
  });
}

function findSectionEntry(path: string, entries: NavigationHistoryEntry[], index: number) {
  const id = recentVisit(path);
  if (!id) return;
  // Never jump across an unrelated page or a parameterized history entry.
  for (const step of [-1, 1]) {
    for (let i = index + step; entries[i]; i += step) {
      const entry = entries[i];
      const candidate = entry.url && section(new URL(entry.url));
      if (!candidate) break;
      if (candidate !== path) continue;
      if (entry.id === id || (id === "previous" && i === index - 1)) return entry;
      break;
    }
  }
}

export function installSiteNavigation() {
  if (typeof window === "undefined" || window.parent !== window || window.opener) return;
  const query = new URLSearchParams(window.location.search);
  if (["preview", "studio-preview", "page-draft", "page-content-preview", "feature-draft"].some(name => query.has(name))) return;
  window.addEventListener("pagehide", rememberPage);
  document.addEventListener("click", revisitSection);
}
