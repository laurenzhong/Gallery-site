import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { installSiteNavigation } from "./siteNavigation.ts";

function tab(t, paths, options = {}) {
  const origin = "https://gallery.test";
  const entries = paths.map((path, index) => ({ url: origin + path, index, id: "id-" + index, key: "entry-" + index }));
  const { window } = new JSDOM('<header class="site-header"><a><span>Menu</span></a></header><main><a>Retry</a></main>', { url: entries[0].url });
  const { document } = window;
  const traversals = [];
  const navigation = {
    currentEntry: entries[0],
    entries: () => entries,
    traverseTo(key) {
      traversals.push(key);
      return { committed: Promise.resolve() };
    },
  };
  Object.assign(globalThis, { window, document, Element: window.Element });
  t.after(() => {
    window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.Element;
  });
  if (!options.legacy) window.navigation = navigation;
  window.opener = options.opener;
  window.scrollTo = t.mock.fn();
  installSiteNavigation();

  function show(index, persisted = true) {
    window.dispatchEvent(new window.PageTransitionEvent("pagehide", { persisted }));
    navigation.currentEntry = entries[index];
    window.history.replaceState(null, "", entries[index].url);
  }
  function click(path, init = {}, attrs = {}, selector = "header") {
    const link = document.querySelector(selector + " a");
    link.href = path;
    for (const [key, value] of Object.entries(attrs)) link.setAttribute(key, value);
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    let handled;
    // Stop JSDOM's default link navigation after the real handler ran.
    document.addEventListener("click", event => {
      handled = event.defaultPrevented;
      event.preventDefault();
    }, { once: true });
    (link.firstElementChild ?? link).dispatchEvent(event);
    for (const name of Object.keys(attrs)) link.removeAttribute(name);
    return handled;
  }
  return { show, click, traversals, window };
}

test("menu revisits use the exact cached entries in either direction, including across sections", t => {
  const { show, click, traversals } = tab(t, ["/photography", "/journal", "/about"]);
  show(1);
  show(2);
  assert.equal(click("/journal"), true);
  show(1);
  assert.equal(click("/about"), true);
  show(2);
  assert.equal(click("/"), true);
  show(0);
  assert.equal(click("/about"), true);
  assert.deepEqual(traversals, ["entry-1", "entry-2", "entry-0", "entry-2"]);
});

test("a current menu link scrolls to the top while a retry link still reloads", t => {
  const { click, window, traversals } = tab(t, ["/journal"]);
  assert.equal(click("/journal"), true);
  assert.equal(window.scrollTo.mock.callCount(), 1);
  assert.equal(click("/journal", {}, {}, "main"), false);
  assert.deepEqual(traversals, []);
});

test("new pages and uncached documents at the top use ordinary navigation", t => {
  const { click, show, traversals } = tab(t, ["/archive", "/photobalcony", "/about"]);
  show(1, false);
  show(2);
  assert.equal(click("/archive"), false);
  assert.equal(click("/map"), false);
  assert.deepEqual(traversals, []);
});

test("section reuse expires exactly 30 minutes after leaving the page", t => {
  const { click, show, traversals } = tab(t, ["/photobalcony", "/about"]);
  const leftAt = Date.now();
  let now = leftAt;
  t.mock.method(Date, "now", () => now);
  show(1);
  now = leftAt + 30 * 60_000 - 1;
  assert.equal(click("/photobalcony"), true);
  now += 1;
  assert.equal(click("/photobalcony"), false);
  assert.deepEqual(traversals, ["entry-0"]);
});

test("a discarded, scrolled document can restore its position, but a failed page must retry", t => {
  const { show, click, traversals, window } = tab(t, ["/journal", "/", "/about"]);
  window.scrollY = 780;
  show(1, false);
  window.document.querySelector("main").setAttribute("data-content-error", "");
  show(2);
  assert.equal(click("/"), false);
  assert.equal(click("/journal"), true);
  assert.deepEqual(traversals, ["entry-0"]);
});

test("never cross a filtered view, story or Studio history entry", t => {
  const { click, show, traversals } = tab(t, ["/archive", "/archive?year=2025", "/journal", "/stories/day", "/map", "/studio", "/about"]);
  for (let i = 1; i <= 6; i++) show(i);
  assert.equal(click("/map"), false);
  show(4);
  assert.equal(click("/journal"), false);
  show(2);
  assert.equal(click("/archive"), false);
  assert.deepEqual(traversals, []);
});

test("preserve modified clicks, other targets, downloads, other origins, fragments and queries", t => {
  const { click, show, traversals } = tab(t, ["/archive", "/about"]);
  show(1);
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { button: 1 }]) {
    assert.equal(click("/archive", init), false);
  }
  for (const attrs of [{ target: "_blank" }, { download: "" }]) assert.equal(click("/archive", {}, attrs), false);
  for (const path of ["https://elsewhere.test/archive", "/archive?view=colour", "/archive#latest", "/archive?page-draft=1"]) {
    assert.equal(click(path), false);
  }
  assert.deepEqual(traversals, []);
});

test("private storage restrictions keep the previous homepage shortcut and native links", t => {
  const { click, show, window, traversals } = tab(t, ["/journal", "/", "/exhibitions"]);
  Object.defineProperty(window, "sessionStorage", { get() { throw new Error("Access denied"); } });
  show(1);
  show(2);
  assert.equal(click("/journal"), false);
  assert.equal(click("/"), true);
  assert.deepEqual(traversals, ["entry-1"]);
});

for (const [name, path, options] of [
  ["legacy browser", "/", { legacy: true }],
  ["presentation window", "/", { opener: {} }],
  ["draft preview", "/?page-draft=1", {}],
]) {
  test(name + " leaves the link alone", t => {
    const { show, click, traversals } = tab(t, [path, "/about"], options);
    show(1);
    assert.equal(click("/"), false);
    assert.deepEqual(traversals, []);
  });
}
