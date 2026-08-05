// Service worker registration and update policy.
//
// Gated on PROD. This matters more than it looks: `npm run dev` is served over
// plain HTTP on a LAN IP so the family iPad can be used for game-feel testing,
// and if a dev build could install a worker there it would pin a
// half-finished arcade onto the tablet with no address bar to escape from.

const PROGRESS_ID = 'swProgress';

let waitingWorker = null;
let onUpdateReady = null;

/** Small pill showing first-install download progress. Parent-facing only. */
function showProgress(done, total) {
  let el = document.getElementById(PROGRESS_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = PROGRESS_ID;
    document.body.appendChild(el);
  }
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  el.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:calc(env(safe-area-inset-bottom) + 18px)',
    'transform:translateX(-50%)',
    'width:180px',
    'height:10px',
    'border-radius:5px',
    'background:rgba(0,0,0,.18)',
    'overflow:hidden',
    'z-index:20',
    'pointer-events:none',
  ].join(';');
  el.innerHTML = `<div style="width:${pct}%;height:100%;background:#ffd400;transition:width 160ms linear"></div>`;

  if (done >= total) {
    setTimeout(() => el.remove(), 900);
  }
}

/**
 * Apply a waiting update. Called at a safe moment — never mid-game, because
 * the games are lazy chunks and swapping the cache underneath a running one
 * can mix versions.
 */
export function applyUpdate() {
  if (!waitingWorker) return false;
  waitingWorker.postMessage({ type: 'skip-waiting' });
  return true;
}

/** True when a newer build is installed and waiting to take over. */
export function updateReady() {
  return waitingWorker !== null;
}

/** Ask the active worker which build it is serving. Used by the parent menu. */
export function getBuildId(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const sw = navigator.serviceWorker?.controller;
    if (!sw) return resolve(null);
    const timer = setTimeout(() => resolve(null), timeoutMs);
    const onMessage = (event) => {
      if (event.data?.type === 'build-id') {
        clearTimeout(timer);
        navigator.serviceWorker.removeEventListener('message', onMessage);
        resolve(event.data.buildId);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    sw.postMessage({ type: 'build-id' });
  });
}

export function registerServiceWorker({ onUpdate } = {}) {
  onUpdateReady = onUpdate ?? null;

  if (!import.meta.env.PROD) return;
  if (!('serviceWorker' in navigator)) return;

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'precache-progress') {
      showProgress(event.data.done, event.data.total);
    }
  });

  // Guard against a reload loop: only reload once, and only if this page was
  // already controlled (i.e. this is a genuine update, not the first install).
  let refreshing = false;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing || !hadController) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        const track = (worker) => {
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorker = worker;
              onUpdateReady?.();
            }
          });
        };

        if (reg.waiting && navigator.serviceWorker.controller) {
          waitingWorker = reg.waiting;
          onUpdateReady?.();
        }
        track(reg.installing);
        reg.addEventListener('updatefound', () => track(reg.installing));

        // The tablet is usually offline, so an update check only ever succeeds
        // on the launches that happen to have wifi. Check on every launch and
        // on every return to the foreground rather than on a timer.
        const check = () => reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      })
      .catch((err) => {
        // Never fatal. An arcade that works online but did not install its
        // worker is still a working arcade.
        console.warn('[arcade] service worker registration failed', err);
      });
  });
}
