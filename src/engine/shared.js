// App-lifetime caches.
//
// Everything here is created once and reused by every game, and everything
// here is tagged `userData.shared = true` so both the ResourcePool and the
// teardown sweep leave it alone.
//
// The point is not memory — a few materials are nothing. It is shader program
// compilation: a fresh MeshLambertMaterial with a new colour compiles a new
// program on first render, and on an iPad that is a visible hitch at exactly
// the moment a child taps something. Sharing materials by their defining
// properties means the program cache is warm after the first game.

import * as THREE from 'three';

const materials = new Map();
let blobShadowTexture = null;

function key(kind, params) {
  return kind + ':' + JSON.stringify(params);
}

function markShared(obj) {
  obj.userData.shared = true;
  return obj;
}

/**
 * A shared, immutable toy material. Do NOT mutate the returned material —
 * every game holding the same key sees the change. If a game needs to animate
 * a colour or opacity, it must make its own via `res.mat(...)`.
 */
export function toyMaterial({ color, shiny = false, transparent = false, opacity = 1 } = {}) {
  const k = key('toy', { color, shiny, transparent, opacity });
  let m = materials.get(k);
  if (!m) {
    m = shiny
      ? new THREE.MeshPhongMaterial({ color, shininess: 60, specular: 0x333333 })
      : new THREE.MeshLambertMaterial({ color });
    if (transparent) {
      m.transparent = true;
      m.opacity = opacity;
    }
    markShared(m);
    materials.set(k, m);
  }
  return m;
}

/** Unlit — for anything that must read as its exact palette colour. */
export function flatMaterial({ color, transparent = false, opacity = 1 } = {}) {
  const k = key('flat', { color, transparent, opacity });
  let m = materials.get(k);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color });
    if (transparent) {
      m.transparent = true;
      m.opacity = opacity;
    }
    markShared(m);
    materials.set(k, m);
  }
  return m;
}

/**
 * A soft radial gradient used as a fake contact shadow on the LOW tier, where
 * real shadow mapping is off. Drawn once into a canvas texture.
 */
export function blobShadow() {
  if (blobShadowTexture) return blobShadowTexture;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.38)');
  g.addColorStop(0.6, 'rgba(0,0,0,0.16)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  blobShadowTexture = new THREE.CanvasTexture(canvas);
  blobShadowTexture.colorSpace = THREE.SRGBColorSpace;
  markShared(blobShadowTexture);
  return blobShadowTexture;
}

/** For the leak test: how much is legitimately retained across games. */
export function sharedCounts() {
  return { materials: materials.size, textures: blobShadowTexture ? 1 : 0 };
}

export { markShared };
