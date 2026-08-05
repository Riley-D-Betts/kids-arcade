// The escape hatch for a tablet stuck on a bad or stale build.
//
// This MUST ship in the first build or it can never rescue a later one — a
// broken worker cannot be replaced by a fix that only exists in the build the
// tablet refuses to fetch.
//
// It lives inside the app, behind the parent gate, because the usual advice
// ("visit /?sw=off in Safari") does not work here: an iOS home-screen web app
// has its own storage container, so clearing Safari's registration leaves the
// installed app's worker and cache completely untouched. And in standalone
// mode there is no address bar to type a URL into anyway.

/**
 * Unregister every worker, delete every cache, then hard-reload.
 * Resolves only if the reload does not happen (i.e. something threw).
 */
export async function nuke() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch (err) {
    console.warn('[arcade] failed to unregister workers', err);
  }

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (err) {
    console.warn('[arcade] failed to clear caches', err);
  }

  // replace() rather than reload() so the dead state is not in history.
  window.location.replace('/');
}

// Also reachable as /?sw=off for the case where the parent is testing in
// Safari rather than from the installed icon. Harmless in standalone mode,
// where the query string cannot be typed.
export function handleNukeQueryParam() {
  if (new URLSearchParams(window.location.search).get('sw') === 'off') {
    nuke();
    return true;
  }
  return false;
}
