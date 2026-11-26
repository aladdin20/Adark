let currentTabId = null;
let currentOrigin = null;

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function ui(settings) {
  document.getElementById("invert").checked = !!settings.invert;
  document.getElementById("darkenBright").checked = !!settings.darkenBright;
  document.getElementById("dimColors").checked = !!settings.dimColors;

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
  chrome.runtime.sendMessage(
    { action: "getSettingsForTab", tabId: currentTabId },
    (res) => {
      const merged = { ...(res?.settings || {}), ...patch };
      chrome.runtime.sendMessage(
        { action: "updateSiteSettings", origin: currentOrigin, tabId: currentTabId, settings: merged },
        (r) => { if (r?.settings) ui(r.settings); }
      );
    }
  );
}

document.getElementById("toggle").addEventListener("click", () => {
  chrome.runtime.sendMessage(
    { action: "getSettingsForTab", tabId: currentTabId },
    (res) => {
      const s = res?.settings || {};
      save({ enabled: !s.enabled });
    }
  );
});

["invert", "darkenBright", "dimColors"].forEach((id) => {
  document.getElementById(id).addEventListener("change", (e) => {
    save({ [id]: e.target.checked });
  });
});

loadState();