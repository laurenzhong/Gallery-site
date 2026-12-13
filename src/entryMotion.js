// Inlined in both document heads, including the pre-rendered photography entry.
(() => {
  const type = performance.getEntriesByType("navigation")[0]?.type;
  const returning = type === "back_forward" || window.navigation?.activation?.navigationType === "traverse";
  const internal = type === "reload" || document.referrer.startsWith(location.origin + "/");
  document.documentElement.dataset.arrival = returning ? "restore" : internal ? "internal" : "first";

  // A cached document can be revealed again without this script running again.
  function skipTraversal(event) {
    const activation = event.activation ?? window.navigation?.activation;
    const restoring = activation?.navigationType === "traverse" || (event.type === "pagereveal" && returning);
    if (restoring && event.viewTransition) {
      // Skipping a pending transition rejects its ready promise.
      event.viewTransition.ready.catch(() => {});
      event.viewTransition.skipTransition();
    }
  }
  window.addEventListener("pageswap", skipTraversal);
  window.addEventListener("pagereveal", skipTraversal);

  if (returning || internal) return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  // Changing the system preference shouldn't replay a title already on screen.
  reduced.addEventListener("change", () => {
    document.documentElement.style.setProperty("--title-motion", "none");
  }, { once: true });
  if (reduced.matches || !/^\/(photography\/?)?$/.test(location.pathname)) return;

  // React may replace the pre-rendered image mid-exposure. Share one timeline
  // and leave the image's responsive sources, priority and final filter alone.
  let started;
  let exposure;
  function stop() {
    document.removeEventListener("load", onCover, true);
    reduced.removeEventListener("change", stop);
    exposure?.cancel();
  }
  function onCover({ target }) {
    if (!(target instanceof HTMLImageElement) || !target.matches(".hero-image")) return;
    if (scrollY || !target.animate) return stop();
    const now = performance.now();
    if (started === undefined) {
      started = now;
      setTimeout(stop, 800);
    }
    exposure = target.animate([{ opacity: 0.82 }, { opacity: 1 }], {
      duration: 800, delay: started - now, easing: "ease-out",
    });
  }
  document.addEventListener("load", onCover, true);
  reduced.addEventListener("change", stop);
  window.addEventListener("pagehide", stop, { once: true });
})();
