import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { contentPageKey, type ContentPageKey } from "../lib/pageContentPages";
import { siteNavLinks } from "../lib/siteNavigation";

function returnToPreviousHomepage(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (contentPageKey(window.location.pathname) === "home" || contentPageKey(event.currentTarget.pathname) !== "home") return;
  const navigation = window.navigation;
  const currentEntry = navigation?.currentEntry;
  if (!navigation?.canGoBack || !currentEntry) return;
  const previous = navigation.entries().find(entry => entry.index === currentEntry.index - 1);
  if (!previous?.url) return;
  const url = new URL(previous.url);
  if (url.origin !== window.location.origin || url.search || url.hash || contentPageKey(url.pathname) !== "home") return;
  event.preventDefault();
  // A history traversal lets the browser restore the existing document and scroll position.
  window.history.back();
}

export function Header({
  currentSection,
  pageTitle,
  pageTitleClassName = "site-header-title",
  scrollWithPage,
  nativeMenu = false,
  initialMenuOpen,
}: {
  nativeMenu?: boolean;
  initialMenuOpen?: boolean;
  currentSection?: ContentPageKey;
  pageTitle?: ReactNode;
  pageTitleClassName?: string;
  scrollWithPage?: "always" | "mobile";
}) {
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(() => initialMenuOpen ??
    (typeof document !== "undefined" && document.querySelector("details.site-document-menu")?.hasAttribute("open") === true));
  const [scrolled, setScrolled] = useState(false);
  const scrollClass = scrollWithPage === "always" ? " site-header--scroll-with-page"
    : scrollWithPage === "mobile" ? " site-header--scroll-with-page-mobile" : "";

  useEffect(() => {
    document.body.classList.toggle("menu-is-open", menuOpen);

    return () => document.body.classList.remove("menu-is-open");
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    const closeMenu = () => setMenuOpen(false);
    const closeOnScroll = () => {
      const header = headerRef.current;
      if (header && getComputedStyle(header).position === "relative") closeMenu();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
        toggleRef.current?.focus({ preventScroll: true });
      }
    };

    window.addEventListener("keydown", closeOnEscape);
    if (scrollWithPage) window.addEventListener("scroll", closeOnScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOnScroll);
    };
  }, [menuOpen, scrollWithPage]);

  useEffect(() => {
    const updateScrolled = () => setScrolled(window.scrollY > 24);
    updateScrolled();
    window.addEventListener("scroll", updateScrolled, { passive: true });
    return () => window.removeEventListener("scroll", updateScrolled);
  }, []);

  const links = siteNavLinks.map((item) => (
    <a key={item.label} href={item.href} aria-current={contentPageKey(item.href) === currentSection ? "page" : undefined} onClick={event => {
      setMenuOpen(false);
      returnToPreviousHomepage(event);
    }}>
      {item.label}
    </a>
  ));

  return (
    <>
      <header
        ref={headerRef}
        className={`site-header${scrolled ? " site-header--scrolled" : ""}${scrollClass}`}
        aria-label="Site header"
      >
        {pageTitle ? <h1 className={pageTitleClassName}>{pageTitle}</h1> : (
        <a className="brand-lockup" href="/" aria-label="Queenstown home" onClick={returnToPreviousHomepage}>
          <span className="brand-mark" aria-hidden="true">
            <svg className="brand-mark-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
              <path
                fill="#0a0a0a"
                fillRule="evenodd"
                d="M 51 13 C 29 13 14 28 14 50 C 14 72 30 87 51 87 C 61 87 70 83 76 77 L 84 86 C 87 89 91 89 94 86 C 97 83 97 79 94 76 L 85 67 C 89 61 91 55 91 49 C 91 28 74 13 51 13 Z M 51 25 C 65 25 77 35 77 50 C 77 64 66 75 51 75 C 36 75 26 65 26 50 C 26 35 37 25 51 25 Z"
              />
              <path
                d="M 28 69 L 39 55 L 49 64 L 62 47 L 76 69 Z"
                fill="#0a0a0a"
                fillOpacity="0.16"
              />
              <path
                d="M 37 51 C 42 43 50 39 59 41"
                fill="none"
                stroke="#0a0a0a"
                strokeWidth="3"
                strokeLinecap="round"
                strokeOpacity="0.28"
              />
              <circle cx="78" cy="78" r="3" fill="#0a0a0a" />
            </svg>
          </span>
          <span className="brand-word">
            Queenstown<em>.top</em>
          </span>
        </a>
        )}

        {nativeMenu ? <details className="site-document-menu" id="site-document-menu">
          <summary className="menu-toggle" aria-label="Menu"><span></span><span></span><span></span></summary>
          <nav className="menu-panel" aria-label="Menu navigation" data-open="true">{links}</nav>
        </details> : <>
          <button
            type="button"
            ref={toggleRef}
            className="menu-toggle"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="site-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span></span>
            <span></span>
            <span></span>
          </button>

          <nav
            className="menu-panel"
            id="site-menu"
            aria-label="Menu navigation"
            data-open={menuOpen}
            inert={!menuOpen}
          >
            {links}
          </nav>
        </>}
      </header>

      <div
        className="menu-overlay"
        data-open={menuOpen}
        aria-hidden="true"
        onClick={() => setMenuOpen(false)}
      />
    </>
  );
}
