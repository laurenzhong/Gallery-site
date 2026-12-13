import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { JSDOM } from "jsdom";
import { usePageSwipe } from "./usePageSwipe.ts";

test("turn one page on a deliberate horizontal swipe and preserve taps and browser gestures", t => {
  const { window } = new JSDOM("<button></button><div class='fn-plates'><img></div>");
  globalThis.window = window;
  window.innerWidth = 390;
  globalThis.matchMedia = () => ({ matches: window.innerWidth <= 800 });
  t.after(() => { window.close(); delete globalThis.window; delete globalThis.matchMedia; });

  const turns = [];
  let handlers;
  function Reader() {
    handlers = usePageSwipe(delta => turns.push(delta));
    return null;
  }
  renderToString(createElement(Reader));
  const touch = {
    pointerType: "touch", isPrimary: true, pointerId: 1, clientX: 195, clientY: 400,
    target: window.document.querySelector("button"),
  };
  const end = (clientX, clientY = 400) => handlers.onPointerUp({ ...touch, clientX, clientY });
  const tap = () => {
    let prevented = false;
    handlers.onClickCapture({ detail: 1, preventDefault() { prevented = true; }, stopPropagation() {} });
    return prevented;
  };
  handlers.onPointerDown(touch);
  end(70);
  assert.ok(tap(), "the swipe must not open a photograph");
  handlers.onPointerDown(touch);
  end(310);
  handlers.onPointerDown(touch);
  end(192);
  assert.equal(tap(), false);
  handlers.onPointerDown(touch);
  end(75, 180);
  handlers.onPointerDown(touch);
  handlers.onPointerCancel();
  end(310);
  handlers.onPointerDown(touch);
  handlers.onPointerDown({ ...touch, isPrimary: false, pointerId: 2 });
  end(310);
  for (const change of [{ clientX: 10 }, { clientX: 380 }, { pointerType: "mouse" },
    { target: window.document.querySelector("img") }]) {
    handlers.onPointerDown({ ...touch, ...change });
    end(change.clientX === 10 ? 195 : 60);
  }
  window.innerWidth = 1440;
  handlers.onPointerDown(touch);
  end(75);
  assert.deepEqual(turns, [1, -1]);
});
