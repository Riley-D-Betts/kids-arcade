// Entry point.
//
// PHASE 0 SCOPE: this file currently stands up a renderer and spins a cube, to
// prove the iOS shell works end to end — no scroll, no zoom, no callout menu,
// correct safe-area behaviour, brand-coloured first paint. Phase 2 replaces the
// bootstrap below with engine/app.js; the input suppression and boot handling
// stay here permanently.

import * as THREE from 'three';
import './styles.css';
import { PALETTE, TOY, BRAND } from './art/palette.js';
import { registerServiceWorker } from './pwa/register.js';
import { maybeShowInstallGuide } from './pwa/install-guide.js';
import { handleNukeQueryParam } from './pwa/nuke.js';

// /?sw=off clears every worker and cache, then reloads. Checked before
// anything else so a bad build can still be escaped. Note this only helps in
// Safari — an installed home-screen app has its own storage container and no
// address bar, which is why the parent menu carries the same action.
if (handleNukeQueryParam()) {
  // nuke() navigates; stop this module from booting a renderer first.
  throw new Error('resetting');
}

// --- Global input suppression -------------------------------------------
// Installed once, before anything else can receive a pointer event.
//
// Note there is deliberately NO timestamp-based double-tap suppressor here.
// `touch-action: none` in styles.css already handles double-tap zoom, and a
// global suppressor breaks multi-finger play — which is the arcade's defining
// interaction, since a toddler will have four fingers on the glass at once.

for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

// Two-finger drags are the pinch/pan gesture. Single-finger moves must stay
// unprevented or the games cannot read drags.
document.addEventListener(
  'touchmove',
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);

document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('selectstart', (e) => e.preventDefault());

// --- Boot screen ---------------------------------------------------------

function dismissBoot() {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.classList.add('gone');
  boot.addEventListener('transitionend', () => boot.remove(), { once: true });
  // Belt and braces: if the transition never fires (backgrounded tab, reduced
  // motion), the child must not be left looking at the boot plate.
  setTimeout(() => boot.remove(), 600);
}

// --- Renderer ------------------------------------------------------------

const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: 'high-performance',
});
renderer.setClearColor(BRAND, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
// NoToneMapping is a frozen decision: the light rig is budgeted so peak
// irradiance lands near 1.05, which keeps saturated toy colours from clipping.
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
camera.position.set(0, 2.5, 7);
camera.lookAt(0, 0.6, 0);

// Standard light rig (art/lighting.js in Phase 5). The 0.45 / 0.70 intensities
// are load-bearing — see the note in art/palette.js.
scene.add(new THREE.HemisphereLight(0xbfe9ff, 0xffe9c8, 0.45));
const key = new THREE.DirectionalLight(0xffffff, 0.7);
key.position.set(4, 8, 5);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = -8;
key.shadow.camera.right = 8;
key.shadow.camera.top = 8;
key.shadow.camera.bottom = -8;
key.shadow.camera.near = 1;
key.shadow.camera.far = 30;
key.shadow.bias = -0.0006;
key.shadow.normalBias = 0.02;
key.shadow.radius = 3;
scene.add(key);

// --- Phase 0 scene: one spinning toy block over grass ---------------------

// Oversized on purpose: a landscape iPad is wide enough that a radius-6 disc
// shows its own edge in the bottom corners, which reads as a rendering bug.
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(30, 64),
  new THREE.MeshLambertMaterial({ color: PALETTE.grass }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const cube = new THREE.Mesh(
  new THREE.BoxGeometry(1.6, 1.6, 1.6),
  new THREE.MeshLambertMaterial({ color: TOY[0] }),
);
cube.position.y = 1.4;
cube.castShadow = true;
scene.add(cube);

// --- Layout --------------------------------------------------------------
// Driven per-frame rather than from a resize listener: iOS fires resize before
// the viewport has settled after a rotation, and visualViewport events are not
// reliable in standalone mode. Cheap enough to just check.

let lastW = 0;
let lastH = 0;

function syncSize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w === lastW && h === lastH) return;
  lastW = w;
  lastH = h;
  // DPR is capped at 2. Retina iPads are fill-rate limited long before they are
  // geometry limited, and DPR 3 buys nothing a child can see.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

// --- Loop ----------------------------------------------------------------

let last = performance.now();
let booted = false;

renderer.setAnimationLoop((now) => {
  // Clamped so a backgrounded tab returning does not integrate a huge dt.
  const dt = Math.min((now - last) / 1000, 1 / 20);
  last = now;

  syncSize();

  cube.rotation.x += dt * 0.6;
  cube.rotation.y += dt * 0.9;
  cube.position.y = 1.4 + Math.sin(now / 500) * 0.18;

  renderer.render(scene, camera);

  if (!booted) {
    booted = true;
    dismissBoot();
    // Shown only in browser mode. A child launching from the home-screen icon
    // is always standalone, so this is unreachable from their path.
    maybeShowInstallGuide();
  }
});

// PROD-gated inside. A dev build must never install a worker on the family
// iPad — there would be no address bar to escape it from.
registerServiceWorker();
