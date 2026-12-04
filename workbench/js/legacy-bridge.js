// Old links such as index.html#know belonged to the lung cancer walkthrough.
// The same check runs on a fresh load and on later hash changes in the same tab.
// The explorer boots only when the fresh load is not on a known legacy hash.

export function installLegacyBridge({ window, legacyRedirect, boot }) {
  function follow() {
    const target = legacyRedirect(window.location.hash);
    if (target) window.location.replace(target);
    return Boolean(target);
  }
  window.addEventListener('hashchange', follow);
  if (!follow()) boot();
}
