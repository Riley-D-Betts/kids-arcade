// Viewport, DPR and safe-area tracking, plus world-space helpers.
//
// Polled per frame rather than driven by resize events. iOS fires resize
// before the viewport has settled after a rotation, visualViewport events are
// unreliable in standalone mode, and reading four numbers is far cheaper than
// getting this wrong.

import * as THREE from 'three';

// Retina iPads are fill-rate limited long before they are geometry limited.
// DPR 3 costs 2.25x the fragments of DPR 2 for nothing a child can see.
const MAX_DPR = 2;

function readInset(name) {
  // env() is only readable via a computed style on an element that uses it.
  // styles.css pads #ui with all four insets, so measure that.
  const ui = document.getElementById('ui');
  if (!ui) return 0;
  const value = parseFloat(getComputedStyle(ui)[name]);
  return Number.isFinite(value) ? value : 0;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {() => THREE.Camera} getCamera
 *   A getter, NOT a camera. Games bring their own camera and the app swaps it
 *   on every mount; capturing one by value here means every later camera keeps
 *   aspect 1 forever, which on a landscape iPad reads as a permanently
 *   zoomed-in view. Ask for the current one each time.
 */
export function createLayout(renderer, getCamera) {
  const state = {
    w: 0,
    h: 0,
    dpr: 1,
    aspect: 1,
    safe: { t: 0, r: 0, b: 0, l: 0 },
    // The CSS-pixel rect the shell has reserved for its own chrome (the home
    // button). Games are told about it so they can keep interactive elements
    // out — and input.js refuses to deliver presses inside it.
    chromeRect: { x: 0, y: 0, w: 0, h: 0 },
    changed: false,
  };

  const listeners = new Set();

  // Which camera we last configured. A camera swap must force a re-sync even
  // when the viewport has not changed, or the incoming camera never gets its
  // aspect set.
  let lastCamera = null;

  function sync(qualityDprCap = MAX_DPR) {
    const camera = getCamera();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, qualityDprCap);

    if (w === state.w && h === state.h && dpr === state.dpr && camera === lastCamera) {
      state.changed = false;
      return false;
    }
    lastCamera = camera;

    state.w = w;
    state.h = h;
    state.dpr = dpr;
    state.aspect = w / h;
    state.safe = {
      t: readInset('paddingTop'),
      r: readInset('paddingRight'),
      b: readInset('paddingBottom'),
      l: readInset('paddingLeft'),
    };

    // Home button: 88x88 at top-right, 28px below the top edge, inside the
    // safe area. Mirrors styles.css #home.
    state.chromeRect = {
      x: w - state.safe.r - 16 - 88,
      y: state.safe.t + 28,
      w: 88,
      h: 88,
    };

    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);

    if (camera.isPerspectiveCamera) {
      camera.aspect = state.aspect;
    } else if (camera.isOrthographicCamera) {
      // Ortho cameras keep a fixed world height and widen with the viewport.
      const halfH = camera.userData.height ? camera.userData.height / 2 : 6;
      camera.top = halfH;
      camera.bottom = -halfH;
      camera.left = -halfH * state.aspect;
      camera.right = halfH * state.aspect;
    }
    camera.updateProjectionMatrix();

    state.changed = true;
    for (const fn of listeners) fn(state);
    return true;
  }

  /**
   * The world-space rectangle visible at `distance` in front of a perspective
   * camera. Games use this to place things relative to the screen edges
   * without hard-coding an aspect ratio.
   */
  function worldRectAt(cam, distance) {
    if (cam.isOrthographicCamera) {
      return { w: cam.right - cam.left, h: cam.top - cam.bottom };
    }
    const h = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * distance;
    return { w: h * cam.aspect, h };
  }

  /**
   * Same, inset by the safe area. Anything a child must be able to reach goes
   * inside this, never the full rect.
   */
  function worldSafeRectAt(cam, distance) {
    const rect = worldRectAt(cam, distance);
    const sx = (state.safe.l + state.safe.r) / state.w;
    const sy = (state.safe.t + state.safe.b) / state.h;
    return { w: rect.w * (1 - sx), h: rect.h * (1 - sy) };
  }

  return {
    state,
    sync,
    worldRectAt,
    worldSafeRectAt,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    get w() {
      return state.w;
    },
    get h() {
      return state.h;
    },
    get dpr() {
      return state.dpr;
    },
    get aspect() {
      return state.aspect;
    },
    get safe() {
      return state.safe;
    },
    get chromeRect() {
      return state.chromeRect;
    },
  };
}

export { MAX_DPR };
