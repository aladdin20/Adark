(function () {
  if (window.__darkModeEngineLoaded) return;
  window.__darkModeEngineLoaded = true;

  const STYLE_ID = "chrome-dark-mode-style";
  const ATTR = "data-dme";
  const ORIGIN = location.origin;

  const DEFAULT_SETTINGS = {
    enabled: true,
    invert: false,
    darkenBright: true,
    dimColors: true,
    brightness: 1,
    saturation: 1
  };

  const LIMITS = {
    brightness: { min: 0.25, max: 1 },
    saturation: { min: 0, max: 1.5 }
  };

  let settings = { ...DEFAULT_SETTINGS };
  let observer = null;

  function clamp(name, value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_SETTINGS[name];
    const { min, max } = LIMITS[name];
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
    let changed = false;

    const bg = parseRGB(cs.backgroundColor);
    if (bg && bg.a > 0.05 && luminance(bg.r, bg.g, bg.b) > 0.75) {
      el.style.setProperty("background-color", toDark(bg.r, bg.g, bg.b, bg.a), "important");
      changed = true;
    }

    const fg = parseRGB(cs.color);
    if (fg && fg.a > 0.05 && luminance(fg.r, fg.g, fg.b) < 0.35) {
      const rep = toLight(fg.r, fg.g, fg.b, fg.a);
      if (rep) { el.style.setProperty("color", rep, "important"); changed = true; }
    }

    const bc = parseRGB(cs.borderTopColor);
    if (bc && bc.a > 0.05 && luminance(bc.r, bc.g, bc.b) > 0.8) {
      el.style.setProperty("border-color", "rgba(80,80,80,0.6)", "important");
      changed = true;
    }

    if (changed) el.setAttribute(ATTR, "1");
  }

  function applyDarkenBright(root = document.body) {
    if (!root) return;
    const htmlCS = getComputedStyle(document.documentElement);
    const htmlBg = parseRGB(htmlCS.backgroundColor);
    if (!htmlBg || htmlBg.a < 0.05 || luminance(htmlBg.r, htmlBg.g, htmlBg.b) > 0.75) {
      document.documentElement.style.setProperty("background-color", "#111", "important");
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode, count = 0;
    while (node) {
      darkenElement(node);
      node = walker.nextNode();
      if (++count > 20000) break;
    }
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
  function resetDarkenBright() {
    document.querySelectorAll(`[${ATTR}]`).forEach((el) => {
      el.removeAttribute(ATTR);
      el.style.removeProperty("background-color");
      el.style.removeProperty("color");
      el.style.removeProperty("border-color");
    });
    document.documentElement.style.removeProperty("background-color");
  }

  function applyAll() {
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