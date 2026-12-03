// Single source of truth for settings.
// Loaded by the service worker (importScripts), the content script (listed first
// under content_scripts.js) and the popup (<script> tag before popup.js).
// Declared with `var` so that loading it twice is harmless.

var DEFAULT_SETTINGS = {
  enabled: true,
  invert: false,
  darkenBright: true,
  dimColors: true,
  brightness: 1,
  saturation: 1
};

// Slider bounds in filter units (1 = neutral). The popup mirrors these as
// percentages on its range inputs.
var FILTER_LIMITS = {
  brightness: { min: 0.25, max: 1 },
  saturation: { min: 0, max: 1.5 }
};

// Storage key holding one site's settings.
function siteKey(origin) {
  return `site_${origin}`;
}
