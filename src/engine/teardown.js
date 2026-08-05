// Scene-graph disposal sweep.
//
// The ResourcePool is the primary mechanism and catches anything a game
// explicitly registered. This is the backstop: it walks whatever is actually
// in the scene and disposes what the pool missed. Between them, a game that
// forgets a `res.geo(...)` still does not leak.
//
// Objects marked `userData.shared = true` are skipped — they belong to
// engine/shared.js and outlive every individual game.

import * as THREE from 'three';

function disposeMaterial(material, seen) {
  if (!material || seen.has(material)) return;
  seen.add(material);
  if (material.userData?.shared) return;

  // Any texture-valued property, whatever it is called.
  for (const value of Object.values(material)) {
    if (value && value.isTexture && !value.userData?.shared) value.dispose();
  }
  material.dispose();
}

/**
 * @param {THREE.Object3D} root
 * @returns {{geometries:number, materials:number}} what was actually disposed
 */
export function teardownScene(root) {
  const seenGeo = new Set();
  const seenMat = new Set();
  let geometries = 0;
  let materials = 0;

  root.traverse((obj) => {
    if (obj.userData?.shared) return;

    if (obj.geometry && !seenGeo.has(obj.geometry) && !obj.geometry.userData?.shared) {
      seenGeo.add(obj.geometry);
      obj.geometry.dispose();
      geometries++;
    }

    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (seenMat.has(m)) continue;
        disposeMaterial(m, seenMat);
        materials++;
      }
    }

    // Lights with shadow maps hold a render target each.
    if (obj.isLight && obj.shadow?.map) {
      obj.shadow.map.dispose();
      obj.shadow.map = null;
    }
  });

  // Detach everything so nothing keeps a reference to the scene graph.
  root.clear();

  return { geometries, materials };
}

/**
 * Remove and dispose a single subtree, for games that build and destroy
 * objects during play (balloons, fish, cards).
 */
export function disposeSubtree(object) {
  object.parent?.remove(object);
  teardownScene(object);
}

export { THREE };
