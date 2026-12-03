(function () {
  if (window.__darkModeEngineLoaded) return;
  window.__darkModeEngineLoaded = true;

  const STYLE_ID = "chrome-dark-mode-style";
  const ATTR = "data-dme";
  const PROPS = ["background-color", "color", "border-color"];
  const ORIGIN = location.origin;
  const WALK_CHUNK = 2000;

  // DEFAULT_SETTINGS / FILTER_LIMITS come from defaults.js, which is injected
  // alongside this file (see manifest.json and pushSettingsToTab).
  let settings = { ...DEFAULT_SETTINGS };
  let observer = null;
  let walkToken = 0;
  let htmlBackground = null;

  function clamp(name, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_SETTINGS[name];
    const { min, max } = FILTER_LIMITS[name];
    return Math.min(max, Math.max(min, n));
  }

  // ---------- Mode 1: Invert (media pass) ----------
  // Inverting <html> would invert images too, so they are flipped back.
  function buildInvertMediaCSS() {
    return `
      img, video, iframe, canvas, svg, picture,
      [style*="background-image"] {
        filter: invert(1) hue-rotate(180deg) !important;
      }
    `;
  }

  // ---------- Combined filter (modes 1, 3 + brightness/saturation sliders) ----------
  // `filter` is not additive: with several rules on html only the last one wins,
  // so every html-level effect has to be merged into a single declaration.
  function buildFilterCSS() {
    const parts = [];
    if (settings.invert) parts.push("invert(1)", "hue-rotate(180deg)");
    if (settings.dimColors) parts.push("brightness(0.85)", "contrast(0.95)", "saturate(0.85)");

    const brightness = clamp("brightness", settings.brightness);
    const saturation = clamp("saturation", settings.saturation);
    if (brightness !== 1) parts.push(`brightness(${brightness})`);
    if (saturation !== 1) parts.push(`saturate(${saturation})`);
    if (!parts.length) return null;

    const background = settings.invert ? "#111" : settings.dimColors ? "#101010" : null;
    return `
      html {
        filter: ${parts.join(" ")} !important;
        ${background ? `background: ${background} !important;` : ""}
      }
    `;
  }

  // ---------- Mode 2: Darken bright ----------
  function luminance(r, g, b) {
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  function parseRGB(str) {
    const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  }

  function toDark(r, g, b, a) {
    const targetLum = 0.08 + luminance(r, g, b) * 0.12;
    return `rgba(${Math.round(r * targetLum)}, ${Math.round(g * targetLum)}, ${Math.round(b * targetLum)}, ${a})`;
  }

  function toLight(r, g, b, a) {
    if (luminance(r, g, b) >= 0.55) return null;
    const tint = 0.75;
    const rr = Math.round(200 + (r / 255) * 55 * tint);
    const gg = Math.round(200 + (g / 255) * 55 * tint);
    const bb = Math.round(200 + (b / 255) * 55 * tint);
    return `rgba(${rr}, ${gg}, ${bb}, ${a})`;
  }

  function darkenElement(el) {
    if (!(el instanceof Element)) return;
    if (el.hasAttribute(ATTR)) return;
    if (el === document.documentElement) return;
    const cs = getComputedStyle(el);
    if (!cs) return;
    const changes = [];

    const bg = parseRGB(cs.backgroundColor);
    if (bg && bg.a > 0.05 && luminance(bg.r, bg.g, bg.b) > 0.75) {
      changes.push(["background-color", toDark(bg.r, bg.g, bg.b, bg.a)]);
    }

    const fg = parseRGB(cs.color);
    if (fg && fg.a > 0.05 && luminance(fg.r, fg.g, fg.b) < 0.35) {
      const rep = toLight(fg.r, fg.g, fg.b, fg.a);
      if (rep) changes.push(["color", rep]);
    }

    const bc = parseRGB(cs.borderTopColor);
    if (bc && bc.a > 0.05 && luminance(bc.r, bc.g, bc.b) > 0.8) {
      changes.push(["border-color", "rgba(80,80,80,0.6)"]);
    }

    if (!changes.length) return;

    // Remember what the page declared inline so switching the mode off puts the
    // site's own values back instead of deleting them.
    const restored = {};
    for (const [prop] of changes) {
      const value = el.style.getPropertyValue(prop);
      if (value) restored[prop] = [value, el.style.getPropertyPriority(prop)];
    }
    el.setAttribute(ATTR, JSON.stringify(restored));

    for (const [prop, value] of changes) el.style.setProperty(prop, value, "important");
  }

  function ensureHtmlBackground() {
    const htmlCS = getComputedStyle(document.documentElement);
    const htmlBg = parseRGB(htmlCS.backgroundColor);
    if (htmlBg && htmlBg.a >= 0.05 && luminance(htmlBg.r, htmlBg.g, htmlBg.b) <= 0.75) return;

    if (htmlBackground === null) {
      htmlBackground = [
        document.documentElement.style.getPropertyValue("background-color"),
        document.documentElement.style.getPropertyPriority("background-color")
      ];
    }
    document.documentElement.style.setProperty("background-color", "#111", "important");
  }

  function schedule(fn) {
    return typeof requestIdleCallback === "function"
      ? requestIdleCallback(fn, { timeout: 250 })
      : requestAnimationFrame(fn);
  }

  // The page is walked in slices. One synchronous pass over every element
  // blocks the main thread, and the old hard limit of 20 000 nodes silently
  // left big pages only partly darkened.
  function applyDarkenBright(root = document.body, token = walkToken) {
    if (!root) return;
    ensureHtmlBackground();

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;

    const step = () => {
      if (token !== walkToken) return; // settings changed mid-walk
      let budget = WALK_CHUNK;
      while (node && budget-- > 0) {
        darkenElement(node);
        node = walker.nextNode();
      }
      if (node) schedule(step);
    };
    step();
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      if (!settings.darkenBright) return;
      for (const m of mutations) {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) {
            darkenElement(n);
            n.querySelectorAll?.("*").forEach(darkenElement);
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observer) { observer.disconnect(); observer = null; }
  }

  // ---------- Apply ----------
  function removeFilterStyles() {
    document.getElementById(STYLE_ID + "-filter")?.remove();
    document.getElementById(STYLE_ID + "-invert-media")?.remove();
  }
  function addStyle(id, textContent) {
    const s = document.createElement("style");
    s.id = id;
    s.textContent = textContent;
    (document.head || document.documentElement).appendChild(s);
  }
  function parseRestored(raw) {
    try { return raw ? JSON.parse(raw) : null; } catch { return null; }
  }

  function resetHtmlBackground() {
    // null means we never touched it, so leave whatever the page set alone.
    if (htmlBackground === null) return;
    if (htmlBackground[0]) {
      document.documentElement.style.setProperty("background-color", htmlBackground[0], htmlBackground[1]);
    } else {
      document.documentElement.style.removeProperty("background-color");
    }
    htmlBackground = null;
  }

  function resetDarkenBright() {
    document.querySelectorAll(`[${ATTR}]`).forEach((el) => {
      const restored = parseRestored(el.getAttribute(ATTR));
      for (const prop of PROPS) {
        const own = restored && restored[prop];
        if (own) el.style.setProperty(prop, own[0], own[1]);
        else el.style.removeProperty(prop);
      }
      el.removeAttribute(ATTR);
    });

    resetHtmlBackground();
  }

  function applyAll() {
    walkToken++;
    removeFilterStyles();
    resetDarkenBright();
    stopObserver();
    if (!settings.enabled) return;

    const filterCss = buildFilterCSS();
    if (filterCss) addStyle(STYLE_ID + "-filter", filterCss);
    if (settings.invert) addStyle(STYLE_ID + "-invert-media", buildInvertMediaCSS());

    if (settings.darkenBright) {
      requestAnimationFrame(() => {
        applyDarkenBright(document.body);
        startObserver();
      });
    }
  }

  // ---------- Messaging ----------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "setSettings") {
      settings = { ...DEFAULT_SETTINGS, ...msg.settings };
      applyAll();
      sendResponse({ ok: true });
    }
    return true;
  });

  // Ask background what settings apply to this origin
  chrome.runtime.sendMessage({ action: "getTabSettings", origin: ORIGIN }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res?.settings) {
      settings = { ...DEFAULT_SETTINGS, ...res.settings };
      if (settings.enabled) applyAll();
    }
  });
})();