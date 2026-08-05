// The single WebGLRenderer, created once and kept for the life of the page.
//
// Creating and destroying a WebGL context per game is a known iOS crash
// vector, and the kids switch games dozens of times without reloading. Games
// get a fresh Scene; the renderer, the canvas and the GL context never change.

import * as THREE from 'three';
import { BRAND } from '../art/palette.js';

// If the context is lost and not restored within this long, reload.
//
// On iPadOS `webglcontextrestored` frequently never fires — WebKit reclaims
// GPU memory on backgrounding, screen lock, or another app's memory pressure,
// and in a large fraction of cases leaves the page on a permanently dead
// canvas. Without this timeout the child is looking at a frozen screen they
// cannot escape, because under Guided Access they cannot even reach the app
// switcher. Everything is precached, so the reload is sub-second and lands on
// the home screen — and a session reset is the difficulty behaviour this
// project wants anyway.
const RESTORE_TIMEOUT_MS = 3000;

export function createRenderer({ canvas, quality }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: quality.tier.antialias,
    alpha: false,
    powerPreference: 'high-performance',
    // Needed so a screenshot or a canvas readback sees anything, and cheap at
    // our fill rates. Also avoids a class of blank-canvas confusion on iOS.
    preserveDrawingBuffer: false,
    // A lost context that fails silently is worse than one that reports.
    failIfMajorPerformanceCaveat: false,
  });

  renderer.setClearColor(BRAND, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Frozen decision: the light rig is budgeted so peak irradiance lands near
  // 1.05. Tone mapping would desaturate the toy palette for no benefit.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = quality.tier.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false;

  let lostTimer = null;
  let onLostCallback = null;

  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      // Without preventDefault the context can never be restored at all.
      event.preventDefault();
      console.warn('[arcade] WebGL context lost');
      onLostCallback?.();

      clearTimeout(lostTimer);
      lostTimer = setTimeout(() => {
        if (document.visibilityState === 'visible') {
          console.warn('[arcade] context not restored; reloading');
          window.location.reload();
        }
      }, RESTORE_TIMEOUT_MS);
    },
    false,
  );

  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      console.info('[arcade] WebGL context restored');
      clearTimeout(lostTimer);
      lostTimer = null;
    },
    false,
  );

  return {
    renderer,
    canvas,

    /** Called when the context is lost, so the shell can show its overlay. */
    onContextLost(fn) {
      onLostCallback = fn;
    },

    /**
     * Antialiasing is fixed at context creation and cannot be toggled. If the
     * quality tier drops to LOW we cannot honour it without recreating the
     * context — which is the iOS crash vector we are avoiding. So AA stays,
     * and the tier's other levers (shadows, particle budget, DPR, segment
     * counts) do the work. Recorded here because it is a real, deliberate
     * gap between what TIERS says and what the renderer does.
     */
    applyTier(tier) {
      renderer.shadowMap.enabled = tier.shadows;
      if (tier.shadows) renderer.shadowMap.needsUpdate = true;
    },

    /** GPU object counts, for the leak test and the debug HUD. */
    stats() {
      return {
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      };
    },

    resetFrameStats() {
      renderer.info.reset();
    },

    dispose() {
      clearTimeout(lostTimer);
      renderer.dispose();
    },
  };
}

export { RESTORE_TIMEOUT_MS };
