// The shared light rig. Every game uses one of these two, which is most of
// what makes eight independently-built games look like one product.
//
// The intensities are load-bearing. With NoToneMapping, 0.45 + 0.70 puts peak
// irradiance near 1.05 — just enough that a white surface reads as white and
// no saturated toy colour clips. Push the key to 1.9 and PALETTE.red loses its
// red channel first and drifts orange-white, which reads as "washed out" long
// before it reads as "bright".

import * as THREE from 'three';

/** Daylight. Used by seven of the eight games. */
export function applyStandardRig(scene, quality, res) {
  const hemi = new THREE.HemisphereLight(0xbfe9ff, 0xffe9c8, 0.45);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 0.7);
  key.position.set(4, 8, 5);
  scene.add(key);
  scene.add(key.target);

  if (quality.shadows) {
    key.castShadow = true;
    const size = quality.tier === 'HIGH' ? 1024 : 512;
    key.shadow.mapSize.set(size, size);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    // Without normalBias, a curved surface self-shadows in bands — very
    // visible on spheres, which is most of this arcade.
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
    // The shadow map is a render target and nothing else disposes it.
    res?.onDispose(() => key.shadow.map?.dispose());
  }

  // A cool rim from behind, HIGH only. Cheap separation from the background
  // without a second shadow pass.
  let rim = null;
  if (quality.tier === 'HIGH') {
    rim = new THREE.DirectionalLight(0xffd9f0, 0.25);
    rim.position.set(-5, 3, -4);
    scene.add(rim);
  }

  return { hemi, key, rim };
}

/**
 * Twilight, for Fireworks. Deliberately NOT night.
 *
 * A screen that approaches black is genuinely frightening to some
 * two-year-olds, and on a tablet held close it also makes the reflection of
 * their own face the brightest thing they can see. The horizon stays lit; the
 * additive spark particles supply the rest.
 */
export function applyNightRig(scene) {
  const hemi = new THREE.HemisphereLight(0x2a2350, 0x120e28, 0.35);
  scene.add(hemi);
  return { hemi, key: null, rim: null };
}
