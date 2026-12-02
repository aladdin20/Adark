let currentTabId = null;
let currentOrigin = null;
let currentSettings = null;

const SLIDERS = [
  { id: "brightness", min: 25, max: 100 },
  { id: "saturation", min: 0, max: 150 }
];

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function ui(settings) {
  currentSettings = settings;

  document.getElementById("invert").checked = !!settings.invert;
  document.getElementById("darkenBright").checked = !!settings.darkenBright;
  document.getElementById("dimColors").checked = !!settings.dimColors;

  SLIDERS.forEach(({ id, min, max }) => {
    const input = document.getElementById(id);
    input.value = Math.min(max, Math.max(min, Math.round((Number(settings[id]) || 1) * 100)));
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

async function loadState() {
  const tab = await getTab();
  if (!tab?.id) return;
  currentTabId = tab.id;
  try { currentOrigin = new URL(tab.url).origin; } catch { currentOrigin = null; }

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
  save({ brightness: 1, saturation: 1 });
});

loadState();
