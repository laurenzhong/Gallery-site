import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { contentPageKey, type ContentPageKey } from "../lib/pageContentPages";
import { siteNavLinks } from "../lib/siteNavigation";

export function Header({
  currentSection,
  pageTitle,
  pageTitleClassName = "site-header-title",
  scrollWithPage,
  nativeMenu = false,
  journalDocumentMenu = false,
  initialMenuOpen,
}: {
  nativeMenu?: boolean;
  journalDocumentMenu?: boolean;
  initialMenuOpen?: boolean;
  currentSection?: ContentPageKey;
  pageTitle?: ReactNode;
  pageTitleClassName?: string;
  scrollWithPage?: "always" | "mobile";
}) {
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [journalMenu] = useState(() => {
    const panel = currentSection === "journal" && typeof document !== "undefined" && document.getElementById("journal-document-menu");
    if (!panel || typeof panel.showPopover !== "function") return null;
    const focused = document.activeElement;
    return {
      open: panel.matches(":popover-open"),
      toggleFocused: focused === panel.previousElementSibling,
      href: focused instanceof HTMLAnchorElement && panel.contains(focused) ? focused.getAttribute("href") : null,
    };
  });
  const [menuOpen, setMenuOpen] = useState(() => initialMenuOpen ?? journalMenu?.open ??
    (typeof document !== "undefined" && document.querySelector("details.site-document-menu")?.hasAttribute("open") === true));
  const [scrolled, setScrolled] = useState(false);
  const scrollClass = scrollWithPage === "always" ? " site-header--scroll-with-page"
    : scrollWithPage === "mobile" ? " site-header--scroll-with-page-mobile" : "";

  useLayoutEffect(() => {
    if (!journalMenu || document.activeElement !== document.body) return;
    if (journalMenu.toggleFocused) toggleRef.current?.focus({ preventScroll: true });
    else if (journalMenu.href) {
      const links = headerRef.current?.querySelectorAll<HTMLAnchorElement>("nav a");
      Array.from(links ?? []).find(link => link.getAttribute("href") === journalMenu.href)?.focus({ preventScroll: true });
    }
  }, [journalMenu]);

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

  const journalLinkTabIndex = journalDocumentMenu || (journalMenu && /^\/journal\/?$/.test(window.location.pathname)) ? 0 : undefined;
  const links = siteNavLinks.map((item) => (
    <a key={item.label} href={item.href} tabIndex={journalLinkTabIndex}
      aria-current={contentPageKey(item.href) === currentSection ? "page" : undefined} onClick={() => setMenuOpen(false)}>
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
        <a className="brand-lockup" href="/" aria-label="Queenstown home">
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
            aria-label={journalDocumentMenu ? "Menu" : menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={journalDocumentMenu ? undefined : menuOpen}
            aria-controls={journalDocumentMenu ? "journal-document-menu" : "site-menu"}
            popoverTarget={journalDocumentMenu ? "journal-document-menu" : undefined}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span></span>
            <span></span>
            <span></span>
          </button>

          <nav
            className="menu-panel"
            id={journalDocumentMenu ? "journal-document-menu" : "site-menu"}
            popover={journalDocumentMenu ? "auto" : undefined}
            aria-label="Menu navigation"
            data-open={journalDocumentMenu || menuOpen}
            inert={!journalDocumentMenu && !menuOpen}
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
