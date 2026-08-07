// Entry point.
//
// Owns the things that must exist before anything else can receive input, and
// the things that outlive every game: the iOS gesture suppressors, the boot
// screen, the service worker, the shell chrome, and the router between the
// home screen and the eight games.

import './styles.css';
import { createApp } from './engine/app.js';
import { home } from './shell/home.js';
import { gameById, GAMES } from './games/registry.js';
import { artBench } from './engine/art-bench.js';
import { DUMMIES } from './engine/dummy-scenes.js';
import { createHomeButton, createGateRing, createRotateHint } from './shell/chrome.js';
import { createParentMenu, loadPrefs } from './shell/parent-menu.js';
import { createTransition } from './shell/transition.js';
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

const transition = createTransition();
const homeButton = createHomeButton({ onHome: () => goHome() });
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

if (prefs.quality !== 'auto') app.quality.lock(prefs.quality);

window.addEventListener('resize', () => rotateHint.update());
window.addEventListener('orientationchange', () => rotateHint.update());

// --- Router --------------------------------------------------------------

// Chunks are cached after the first load, so re-entering a game is instant.
const loaded = new Map();
let busy = false;

function showHome() {
  app.mount(home);
  homeButton.hide();
}

async function launch(id) {
  const entry = gameById(id);
  if (!entry || busy) return;
  busy = true;

  await transition.cover(async () => {
    try {
      let module = loaded.get(id);
      if (!module) {
        module = (await entry.load()).default;
        loaded.set(id, module);
      }
      app.mount(module);
      homeButton.show();
    } catch (err) {
      // A chunk that will not load must never strand a child on a blank
      // screen. Put them back somewhere they can touch.
      console.error(`[arcade] failed to launch ${id}`, err);
      showHome();
    }
  });

  busy = false;
}

async function goHome() {
  if (busy) return;
  busy = true;
  await transition.cover(() => showHome());
  busy = false;
}

app.onLaunch(launch);
showHome();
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

// Deep links for on-device testing: /?game=balloon-pop, /?scene=art
{
  const params = new URLSearchParams(location.search);
  const wanted = params.get('game');
  if (wanted) launch(wanted);
  else if (params.get('scene') === 'art') {
    app.mount(artBench);
    homeButton.show();
  }
}

// Test and on-device harness.
window.__arcade = {
  app,
  games: GAMES.map((g) => g.id),
  launch,
  goHome,
  showHome,
  mountArtBench: () => app.mount(artBench),
  // Engine-level harness: the dummy scenes deliberately allocate the things
  // that leak in practice (per-instance geometry, a canvas texture, an
  // unregistered mesh), so the engine tests exercise teardown rather than the
  // well-behaved real games.
  mountDummy: (i) => {
    const instance = app.mount(DUMMIES[i % DUMMIES.length]);
    if (instance?.camera) app.setCamera(instance.camera);
    homeButton.show();
    return instance;
  },
  stats: () => app.stats(),
  home: homeButton,
  parentMenu,
  rotateHint,
};
