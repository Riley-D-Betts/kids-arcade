// Entry point.
//
// Owns the things that must exist before anything else can receive input, and
// the things that outlive every game: the iOS gesture suppressors, the boot
// screen, the service worker, and the app itself.
//
// PHASE 2 SCOPE: there is no home screen or game registry yet, so this mounts
// one of two dummy scenes and exposes a small harness on window.__arcade for
// the leak test. Phase 6 replaces that with the real shell.

import './styles.css';
import { createApp } from './engine/app.js';
import { DUMMIES } from './engine/dummy-scenes.js';
import { artBench } from './engine/art-bench.js';
import { createHomeButton, createGateRing, createRotateHint } from './shell/chrome.js';
import { createParentMenu, loadPrefs } from './shell/parent-menu.js';
import { registerServiceWorker } from './pwa/register.js';
import { maybeShowInstallGuide } from './pwa/install-guide.js';
import { handleNukeQueryParam } from './pwa/nuke.js';

// /?sw=off clears every worker and cache, then reloads. Checked first so a bad
// build can still be escaped. Only helps in Safari — an installed home-screen
// app has its own storage container and no address bar, which is why the
// parent menu carries the same action.
if (handleNukeQueryParam()) {
  throw new Error('resetting');
}

// --- Global input suppression -------------------------------------------
// Installed once, before anything can receive a pointer event.
//
// Deliberately NO timestamp-based double-tap suppressor: `touch-action: none`
// in styles.css already handles double-tap zoom, and a global suppressor
// breaks multi-finger play — which is the arcade's defining interaction, since
// a toddler will have four fingers on the glass at once.

for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// Two-finger drags are the pinch/pan gesture. Single-finger moves must stay
// unprevented or games cannot read drags.
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);

document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('selectstart', (e) => e.preventDefault());

// --- Boot ----------------------------------------------------------------

function dismissBoot() {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('gone');
  boot.addEventListener('transitionend', () => boot.remove(), { once: true });
  // If the transition never fires (backgrounded, reduced motion), the child
  // must not be left looking at the boot plate.
  setTimeout(() => boot.remove(), 600);
}

const prefs = loadPrefs();
const app = createApp({ canvas: document.getElementById('gl'), initialMuted: prefs.muted });

// --- Shell chrome --------------------------------------------------------

const home = createHomeButton({ onHome: () => app.goHome() });
const gateRing = createGateRing();
const rotateHint = createRotateHint();

const parentMenu = createParentMenu({
  onMuteChange: (muted) => app.audio.setMuted(muted),
  onQualityChange: (value) => {
    if (value === 'auto') app.quality.unlock();
    else app.quality.lock(value);
  },
});

app.input.onParentGateProgress((p) => gateRing.set(p));
app.input.onParentGate(() => {
  gateRing.hide();
  parentMenu.open();
});

// Apply the saved quality preference before anything renders.
if (prefs.quality !== 'auto') app.quality.lock(prefs.quality);

window.addEventListener('resize', () => rotateHint.update());
window.addEventListener('orientationchange', () => rotateHint.update());

// The dummy scenes carry their own camera; the real camera rig arrives in
// phase 5.
const SCENES = [...DUMMIES, artBench];

function mountDummy(index) {
  const instance = app.mount(SCENES[index % SCENES.length]);
  if (instance?.camera) app.setCamera(instance.camera);
  home.show();
  return instance;
}

// ?scene=art mounts the art bench directly, so phase 5 can be eyeballed on the
// tablet without cycling through the dummies.
const wanted = new URLSearchParams(location.search).get('scene');
mountDummy(wanted === 'art' ? SCENES.indexOf(artBench) : 0);
app.start();

// Dismiss the boot screen once a frame has actually rendered, not on a timer.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    dismissBoot();
    // Browser mode only — a child launching from the home-screen icon is
    // always standalone, so this is unreachable from their path.
    maybeShowInstallGuide();
  });
});

// PROD-gated inside. A dev build must never install a worker onto the family
// iPad, where there is no address bar to escape it from.
registerServiceWorker();

// Harness for tests and on-device poking. Phase 6 narrows this to the shell.
window.__arcade = {
  app,
  mountDummy,
  SCENES,
  mountArtBench: () => {
    const i = SCENES.indexOf(artBench);
    return mountDummy(i);
  },
  stats: () => app.stats(),
  goHome: () => {
    app.goHome();
    home.hide();
  },
  home,
  parentMenu,
  rotateHint,
};
