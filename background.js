importScripts("defaults.js");

// ---------- Helpers ----------
function originOf(url) {
  try { return new URL(url).origin; } catch { return null; }
}

async function getSiteSettings(origin) {
  if (!origin) return { ...DEFAULT_SETTINGS };
  const { [siteKey(origin)]: s } = await chrome.storage.local.get(siteKey(origin));
  return { ...DEFAULT_SETTINGS, ...(s || {}) };
}

async function setSiteSettings(origin, settings) {
  if (!origin) return;
  await chrome.storage.local.set({ [siteKey(origin)]: settings });
}

function badgeFor(settings) {
  if (!settings.enabled) return { text: "" };
  const flags = [
    settings.invert ? "I" : "",
    settings.darkenBright ? "B" : "",
    settings.dimColors ? "D" : ""
  ].join("");
  return { text: flags || "ON", color: "#2b7a2b" };
}

async function updateBadge(tabId, settings) {
  const b = badgeFor(settings);
  await chrome.action.setBadgeText({ tabId, text: b.text });
  if (b.color) await chrome.action.setBadgeBackgroundColor({ tabId, color: b.color });
}

async function pushSettingsToTab(tabId, settings) {
  try {
    await chrome.tabs.sendMessage(tabId, { action: "setSettings", settings });
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["defaults.js", "content.js"] });
      await new Promise((r) => setTimeout(r, 50));
      await chrome.tabs.sendMessage(tabId, { action: "setSettings", settings });
    } catch (err) {
      console.warn("pushSettingsToTab failed:", err);
    }
  }
}

// ---------- Messaging ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Content script asks: "what settings apply to me?"
  if (msg.action === "getTabSettings") {
    const origin = msg.origin || originOf(sender.tab?.url);
    getSiteSettings(origin).then((s) => sendResponse({ settings: s, origin }));
    return true;
  }

  // Popup asks for settings of the active tab's origin
  if (msg.action === "getSettingsForTab") {
    chrome.tabs.get(msg.tabId).then(async (tab) => {
      const origin = originOf(tab.url);
      const s = await getSiteSettings(origin);
      sendResponse({ settings: s, origin });
    }).catch(() => sendResponse({ settings: DEFAULT_SETTINGS, origin: null }));
    return true;
  }

  // Popup updates settings for an origin
  if (msg.action === "updateSiteSettings") {
    const { origin, settings, tabId } = msg;
    setSiteSettings(origin, { ...DEFAULT_SETTINGS, ...settings })
      .then(() => pushSettingsToTab(tabId, settings))
      .then(() => updateBadge(tabId, settings))
      .then(() => sendResponse({ ok: true, settings }));
    return true;
  }

  // Popup resets one site back to the built-in defaults
  if (msg.action === "resetSite") {
    const { origin, tabId } = msg;
    if (!origin) {
      sendResponse({ ok: false, settings: { ...DEFAULT_SETTINGS } });
      return true;
    }
    chrome.storage.local
      .remove(siteKey(origin))
      .then(() => pushSettingsToTab(tabId, DEFAULT_SETTINGS))
      .then(() => updateBadge(tabId, DEFAULT_SETTINGS))
      .then(() => sendResponse({ ok: true, settings: { ...DEFAULT_SETTINGS } }))
      .catch((err) => {
        console.warn("resetSite failed:", err);
        sendResponse({ ok: false, settings: { ...DEFAULT_SETTINGS } });
      });
    return true;
  }
});

// ---------- Shortcut ----------
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-dark") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const origin = originOf(tab.url);
  if (!origin) return;

  const current = await getSiteSettings(origin);
  const updated = { ...current, enabled: !current.enabled };
  await setSiteSettings(origin, updated);
  await pushSettingsToTab(tab.id, updated);
  await updateBadge(tab.id, updated);
});

// ---------- Apply on load (per site) ----------
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  if (!tab.url || !tab.url.startsWith("http")) return;
  const origin = originOf(tab.url);
  const s = await getSiteSettings(origin);
  await updateBadge(tabId, s);
  if (s.enabled) {
    setTimeout(() => pushSettingsToTab(tabId, s), 100);
  }
});

// ---------- Restore badge on tab activation ----------
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId);
  const origin = originOf(tab.url);
  const s = await getSiteSettings(origin);
  updateBadge(tabId, s);
});