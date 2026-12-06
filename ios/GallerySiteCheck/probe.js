(() => {
  const now = () => Math.round(performance.now());
  const at = (value) => value > 0 ? Math.round(value) : null;
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const viewport = () => ({width: innerWidth, height: innerHeight, dpr: devicePixelRatio});
  const paints = {};
  const collectPaints = entries => {
    for (const entry of entries) paints[entry.name] = at(entry.startTime);
  };
  try {
    const observer = new PerformanceObserver(list => collectPaints(list.getEntries()));
    observer.observe({type: "paint", buffered: true});
  } catch {}
  performance.setResourceTimingBufferSize(3500);

  function navigation() {
    const nav = performance.getEntriesByType("navigation")[0];
    collectPaints(performance.getEntriesByType("paint"));
    return {
      dnsMs: nav?.domainLookupEnd ? Math.round(nav.domainLookupEnd - nav.domainLookupStart) : null,
      connectionMs: nav?.connectEnd ? Math.round(nav.connectEnd - nav.connectStart) : null,
      tlsMs: nav?.secureConnectionStart ? Math.round(nav.connectEnd - nav.secureConnectionStart) : null,
      ttfbMs: at(nav?.responseStart),
      htmlEndMs: at(nav?.responseEnd),
      domInteractiveMs: at(nav?.domInteractive),
      domContentLoadedMs: at(nav?.domContentLoadedEventEnd),
      windowLoadMs: at(nav?.loadEventEnd),
      firstPaintMs: paints["first-paint"] ?? null,
      firstContentfulPaintMs: paints["first-contentful-paint"] ?? null,
      protocol: nav?.nextHopProtocol || null,
    };
  }

  function visible(node, rail) {
    const rect = node.getBoundingClientRect();
    const frame = rail?.getBoundingClientRect();
    const style = getComputedStyle(node);
    const width = Math.min(innerWidth, rect.right, frame?.right ?? innerWidth)
      - Math.max(0, rect.left, frame?.left ?? 0);
    const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
    return rect.width > 0 && width > Math.min(25, rect.width * 0.45)
      && height > Math.min(20, rect.height * 0.4) && style.visibility === "visible" && style.display !== "none";
  }

  function neutralBackground(element, root) {
    for (let node = element; node && node !== root.parentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage !== "none") return null;
      const numbers = style.backgroundColor.match(/[\d.]+/g)?.map(Number) || [];
      if (numbers.length < 3 || (numbers[3] ?? 1) < 0.8) continue;
      const rgb = numbers.slice(0, 3);
      const shade = (rgb[0] + rgb[1] + rgb[2]) / 3;
      if (Math.max(...rgb) - Math.min(...rgb) > 18 || shade > 215) return null;
      return {kind: shade <= 38 ? "黑色" : "灰色", color: style.backgroundColor};
    }
    return null;
  }

  function imageGroup(image, step) {
    if (image.matches(".landscape-thumb img")) return "缩略图";
    if (image.matches(".landscape-image--active")) return "主图";
    if (step.target.includes("__map")) return "地图瓦片";
    return "照片";
  }

  function selectedImages(root, step) {
    if (!step.images) return [];
    const tiles = step.target.includes("__map");
    return [...root.querySelectorAll(step.images)].filter(image => {
      if (!tiles && !visible(image, image.closest(".landscape-thumbs, .gallery-rail, .plants-reference-squares"))) return false;
      if (image.matches(".landscape-image--previous, .balcony-carousel-image--previous")) return false;
      if (!tiles) return true;
      const rect = image.getBoundingClientRect();
      const frame = root.getBoundingClientRect();
      const minHeight = Math.min(rect.bottom, frame.bottom, innerHeight) - Math.max(rect.top, frame.top, 0);
      const minWidth = Math.min(rect.right, frame.right, innerWidth) - Math.max(rect.left, frame.left, 0);
      return minHeight > 12 && minWidth > 12;
    }).slice(0, 40);
  }

  function resources(images) {
    return images.map(image => {
      const list = image.url ? performance.getEntriesByName(image.url, "resource") : [];
      const info = list.find(item => item.transferSize > 0) ?? list.at(-1);
      return {...image, requestStartMs: info ? at(info.startTime) : null,
        responseEndMs: info ? at(info.responseEnd) : null,
        transferBytes: info?.transferSize || null};
    });
  }

  let run;
  async function start(step) {
    const state = {entry: Boolean(step.entry), triggeredMs: step.entry ? 0 : now(),
      elapsedMs: 0, targetMs: null, firstPhotoMs: null, mainPhotoMs: null, thumbnailsMs: null,
      visualReadyMs: null, status: "running", notes: [], placeholders: [], images: []};
    run = state;
    let root;
    let lastSet = "";
    let stableSince = 0;
    let firstScroll = true;
    const decoded = new WeakMap();
    const observedBackgrounds = new Map();
    const startTime = now();
    const elapsed = () => now() - state.triggeredMs;
    while (now() - startTime < 12500) {
      root = document.querySelector(step.target);
      if (!root || !root.getBoundingClientRect().height) {
        await sleep(50);
        continue;
      }
      const anchor = step.scroll ? root.querySelector(step.scroll) || root : root;
      if (firstScroll && !state.entry) {
        firstScroll = false;
        anchor.scrollIntoView({block: step.scroll ? "end" : "start", behavior: "instant"});
        await nextFrame();
        await nextFrame();
      }
      state.targetMs ??= elapsed();
      const images = selectedImages(root, step);
      const waitingBackgrounds = new Set();
      state.images = images.map((image, index) => {
        const group = imageGroup(image, step);
        const url = image.currentSrc || image.src || null;
        const ready = Boolean(image.complete && image.naturalWidth && url);
        let item = decoded.get(image);
        if (!item || item.url !== url) {
          item = {url, decodedMs: null, pending: false};
          decoded.set(image, item);
        }
        if (ready && !item.pending && item.decodedMs === null) {
          item.pending = true;
          const decode = step.target.includes("__map") ? Promise.resolve() : image.decode();
          decode.then(nextFrame).then(nextFrame).then(() => {
            if (image.isConnected && (image.currentSrc || image.src) === url) item.decodedMs = elapsed();
          }).catch(() => { item.pending = false; });
        }
        if (item.decodedMs === null && !image.naturalWidth) {
          const color = neutralBackground(image.parentElement || image, root);
          if (color) {
            const key = group + color.kind + color.color;
            waitingBackgrounds.add(key);
            if (!observedBackgrounds.has(key)) {
              observedBackgrounds.set(key, {...color, group, firstMs: elapsed(), lastMs: elapsed()});
            }
            observedBackgrounds.get(key).lastMs = elapsed();
          }
        }
        return {index: index + 1, group, url, decodedMs: item.decodedMs, intrinsicWidth: image.naturalWidth || null,
          failed: Boolean(url && image.complete && !image.naturalWidth)};
      });
      if (!state.images.length && step.images) {
        const color = neutralBackground(anchor, root);
        if (color) {
          const key = color.kind + color.color;
          waitingBackgrounds.add(key);
          if (!observedBackgrounds.has(key)) observedBackgrounds.set(key,
            {...color, group: "区块", firstMs: elapsed(), lastMs: elapsed()});
          observedBackgrounds.get(key).lastMs = elapsed();
        }
      }
      state.placeholders = [...observedBackgrounds.values()];
      if (waitingBackgrounds.size) state.lastPlaceholderMs = elapsed();
      const readyTimes = state.images.map(image => image.decodedMs).filter(value => value !== null);
      if (readyTimes.length) state.firstPhotoMs ??= Math.min(...readyTimes);
      const main = state.images.find(image => image.group === "主图" && image.decodedMs !== null);
      if (main) state.mainPhotoMs ??= main.decodedMs;
      const thumbs = state.images.filter(image => image.group === "缩略图");
      if (thumbs.length && thumbs.every(image => image.decodedMs !== null)) {
        state.thumbnailsMs = Math.max(...thumbs.map(image => image.decodedMs));
      }
      const fingerprint = state.images.map(image => image.url || "待下发").join("|");
      if (fingerprint !== lastSet) {
        lastSet = fingerprint;
        stableSince = now();
      }
      const hasRequiredContent = step.carousel ? thumbs.length > 0 && state.images.some(image => image.group === "主图")
        : (!step.images || state.images.length > 0);
      if ((!step.ready || root.querySelector(step.ready)) && hasRequiredContent
          && state.images.every(image => image.decodedMs !== null) && now() - stableSince > 160) {
        await nextFrame();
        state.visualReadyMs = state.images.length ? Math.max(...state.images.map(image => image.decodedMs)) : elapsed();
        state.status = "complete";
        break;
      }
      await sleep(45);
    }
    state.elapsedMs = elapsed();
    if (state.status === "running") state.status = root ? "timeout" : "missing";
    if (state.status !== "complete" && step.images && !state.images.length) {
      state.notes.push("在测量窗口内未检测到可见照片或瓦片");
    }
  }

  globalThis.gallerySiteCheck = {
    navigation,
    start(step) { start(step).catch(error => { if (run) { run.status = "error"; run.notes.push(String(error)); } }); },
    state() {
      if (!run) return null;
      return {...run, url: location.origin + location.pathname, viewport: viewport(),
        elapsedMs: run.status === "running" ? now() - run.triggeredMs : run.elapsedMs, images: resources(run.images)};
    },
  };
})();
