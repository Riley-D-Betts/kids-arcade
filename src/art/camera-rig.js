// Camera presets. One unit is roughly 10 cm, Y up.
//
// Games name a preset rather than positioning a camera, so the sense of scale
// is consistent across the arcade — a balloon in one game is the same size as
// a balloon in another, and a child moving between games is not re-learning
// how big things are.

import * as THREE from 'three';

export const PRESETS = {
  // Shape Sorter, Memory Match, Counting Zoo, Color Mixer: looking down at a
  // table, the way a child sits over real toys.
  table: { fov: 42, pos: [0, 6.5, 10], look: [0, 1.2, 0] },

  // Fish Catch. A FRONT view, not an overhead one — an overhead camera cannot
  // show a glass pane, a water surface, or vertical seaweed, which is most of
  // what makes it read as a tank.
  tank: { fov: 40, pos: [0, 2.5, 11], look: [0, 1.5, 0] },

  // Balloon Pop, Fireworks. Looking up.
  sky: { fov: 55, pos: [0, 4, 14], look: [0, 7, 0] },

  // Silly Drive.
  road: { fov: 52, pos: [0, 3.2, 7], look: [0, 1.5, -6] },

  // The home screen and any flat overlay.
  ortho: { type: 'ortho', height: 12, pos: [0, 0, 10], look: [0, 0, 0] },
};

/**
 * @param {keyof PRESETS} name
 * @param {{w:number,h:number,aspect:number}} layout
 */
export function createCamera(name, layout) {
  const preset = PRESETS[name] ?? PRESETS.table;
  const aspect = layout?.aspect || 1;

  let camera;
  if (preset.type === 'ortho') {
    const half = preset.height / 2;
    camera = new THREE.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.1, 200);
    // layout.sync reads this to keep world height fixed as the viewport widens.
    camera.userData.height = preset.height;
  } else {
    camera = new THREE.PerspectiveCamera(preset.fov, aspect, 0.1, 200);
  }

  camera.position.set(...preset.pos);
  camera.lookAt(new THREE.Vector3(...preset.look));
  camera.userData.preset = name;
  return camera;
}
