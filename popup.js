let currentTabId = null;
let currentOrigin = null;
let currentSettings = null;
let restricted = false;
let lastLocalWrite = 0;

const SLIDERS = [{ id: "brightness" }, { id: "saturation" }];
const CONTROLS = [
  "toggle", "invert", "darkenBright", "dimColors",
  "brightness", "saturation", "reset-adjust", "reset-site"
];

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function setControlsEnabled(on) {
  CONTROLS.forEach((id) => {
    document.getElementById(id).disabled = !on;
  });
}

function sliderPct(id, value) {
  const n = Number(value);
  if (Number.isFinite(n)) return Math.round(n * 100);
  return Math.round(DEFAULT_SETTINGS[id] * 100);
}

function ui(settings) {
  currentSettings = settings;

  document.getElementById("invert").checked = !!settings.invert;
  document.getElementById("darkenBright").checked = !!settings.darkenBright;
  document.getElementById("dimColors").checked = !!settings.dimColors;

  SLIDERS.forEach(({ id }) => {
    const input = document.getElementById(id);
    const { min, max } = FILTER_LIMITS[id];
    const minPct = Math.round(min * 100);
    const maxPct = Math.round(max * 100);
    input.min = String(minPct);
    input.max = String(maxPct);
    input.value = String(Math.min(maxPct, Math.max(minPct, sliderPct(id, settings[id]))));
    document.getElementById(`${id}-value`).textContent = `${input.value}%`;
  });

  const btn = document.getElementById("toggle");
  if (settings.enabled) {
    btn.textContent = "Disable on this site";
    btn.classList.remove("off");
  } else {
    btn.textContent = "Enable on this site";
    btn.classList.add("off");
  }
  document.getElementById("status").textContent = settings.enabled
    ? `Dark: ON — ${currentOrigin || "this site"}`
    : `Dark: OFF — ${currentOrigin || "this site"}`;
}

function showUnavailable() {
  restricted = true;
  currentSettings = null;
  document.getElementById("status").textContent = "Not available on this page";
  document.getElementById("toggle").textContent = "Enable on this site";
  setControlsEnabled(false);
}

async function loadState() {
  const tab = await getTab();
  if (!tab?.id) return;
  currentTabId = tab.id;
  try { currentOrigin = new URL(tab.url).origin; } catch { currentOrigin = null; }

  // Chrome's own pages, the web store and file:// listings refuse to run the
  // content script, so there is nothing for these controls to change.
  if (!/^https?:$/.test(tab.url || "")) {
    showUnavailable();
    return;
  }

  restricted = false;
  setControlsEnabled(true);

  chrome.runtime.sendMessage(
    { action: "getSettingsForTab", tabId: tab.id },
    (res) => {
      if (res?.settings) {
        if (res.origin) currentOrigin = res.origin;
        ui(res.settings);
      }
    }
  );
}

function save(patch) {
  if (restricted || !currentTabId || !currentOrigin) return;
  lastLocalWrite = Date.now();
  const merged = { ...(currentSettings || {}), ...patch };
  chrome.runtime.sendMessage(
    { action: "updateSiteSettings", origin: currentOrigin, tabId: currentTabId, settings: merged },
    (r) => { if (r?.settings) ui(r.settings); }
  );
}

// Slider drags fire many events: show the value at once, persist a moment later.
let saveTimer = null;
function saveSoon(patch) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(patch), 150);
}

document.getElementById("toggle").addEventListener("click", () => {
  save({ enabled: !currentSettings?.enabled });
});

["invert", "darkenBright", "dimColors"].forEach((id) => {
  document.getElementById(id).addEventListener("change", (e) => {
    save({ [id]: e.target.checked });
  });
});

SLIDERS.forEach(({ id }) => {
  const input = document.getElementById(id);
  const readout = document.getElementById(`${id}-value`);

  input.addEventListener("input", () => {
    readout.textContent = `${input.value}%`;
    saveSoon({ [id]: Number(input.value) / 100 });
  });

  // Releasing the slider persists right away instead of waiting for the timer.
  input.addEventListener("change", () => {
    clearTimeout(saveTimer);
    save({ [id]: Number(input.value) / 100 });
  });
});

document.getElementById("reset-adjust").addEventListener("click", () => {
  save({ brightness: DEFAULT_SETTINGS.brightness, saturation: DEFAULT_SETTINGS.saturation });
});

document.getElementById("reset-site").addEventListener("click", () => {
  if (restricted || !currentTabId || !currentOrigin) return;
  lastLocalWrite = Date.now();
  chrome.runtime.sendMessage(
    { action: "resetSite", origin: currentOrigin, tabId: currentTabId },
    (r) => { if (r?.settings) ui(r.settings); }
  );
});

// Keep the popup honest when the shortcut, another window or the reset button
// changes the settings underneath it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || restricted || !currentOrigin) return;
  if (Date.now() - lastLocalWrite < 500) return;
  const change = changes[siteKey(currentOrigin)];
  if (change) ui({ ...DEFAULT_SETTINGS, ...(change.newValue || {}) });
});

loadState();
