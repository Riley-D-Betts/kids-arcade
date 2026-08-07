// Home-screen tile icons.
//
// These live in the ENTRY chunk, not in the game chunks. That is the whole
// reason they exist as separate builders rather than being exported from each
// game: the home screen needs an icon for all eight games at once, and
// importing eight game modules to get them would hoist every game into the
// entry chunk and make the lazy loading a lie. verify-dist asserts the chunks
// really are separate.
//
// Each is a tiny Object3D — a few hundred triangles at most — built from the
// same primitives as the game it represents, so the tile looks like a small
// piece of the game rather than a symbol for it.

import * as THREE from 'three';
import { PALETTE } from '../art/palette.js';
import { teardrop, roundedBox, dome } from '../art/shapes.js';

const lambert = (color) => new THREE.MeshLambertMaterial({ color });

function collect(group) {
  const geometries = [];
  const materials = [];
  group.traverse((o) => {
    if (o.geometry) geometries.push(o.geometry);
    if (o.material) materials.push(o.material);
  });
  group.userData.geometries = geometries;
  group.userData.materials = materials;
  return group;
}

/** Three balloons on strings. */
export function balloonPopIcon() {
  const g = new THREE.Group();
  const colors = [PALETTE.red, PALETTE.yellow, PALETTE.blue];
  colors.forEach((c, i) => {
    const b = new THREE.Mesh(teardrop(0.3, 14), lambert(c));
    b.position.set((i - 1) * 0.42, 0.18 + (i === 1 ? 0.22 : 0), 0);
    g.add(b);
  });
  return collect(g);
}

/** A burst of rays. */
export function fireworksIcon() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), lambert(PALETTE.yellow));
  g.add(core);
  const rayGeo = new THREE.CapsuleGeometry(0.045, 0.34, 3, 8);
  const colors = [PALETTE.pink, PALETTE.teal, PALETTE.yellow, PALETTE.orange];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ray = new THREE.Mesh(rayGeo, lambert(colors[i % colors.length]));
    ray.position.set(Math.cos(a) * 0.38, Math.sin(a) * 0.38, 0);
    ray.rotation.z = a - Math.PI / 2;
    g.add(ray);
  }
  return collect(g);
}

/** Two face-down cards, one flipping. */
export function memoryMatchIcon() {
  const g = new THREE.Group();
  const back = new THREE.Mesh(roundedBox(0.5, 0.66, 0.08, 0.08), lambert(PALETTE.indigo));
  back.position.set(-0.3, 0, 0);
  back.rotation.z = 0.12;
  g.add(back);

  const front = new THREE.Mesh(roundedBox(0.5, 0.66, 0.08, 0.08), lambert(PALETTE.cream));
  front.position.set(0.3, 0.02, 0.05);
  front.rotation.z = -0.1;
  g.add(front);

  const pip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), lambert(PALETTE.pink));
  pip.position.set(0.3, 0.02, 0.12);
  g.add(pip);
  return collect(g);
}

/** A plaque with three pips. */
export function countingZooIcon() {
  const g = new THREE.Group();
  const plaque = new THREE.Mesh(roundedBox(0.78, 0.78, 0.14, 0.14), lambert(PALETTE.green));
  g.add(plaque);
  const pipGeo = new THREE.SphereGeometry(0.09, 10, 8);
  const pipMat = lambert(PALETTE.white);
  for (const [x, y] of [
    [-0.2, 0.2],
    [0, 0],
    [0.2, -0.2],
  ]) {
    const p = new THREE.Mesh(pipGeo, pipMat);
    p.position.set(x, y, 0.1);
    g.add(p);
  }
  return collect(g);
}

/** A fish. */
export function fishCatchIcon() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 12), lambert(PALETTE.orange));
  body.scale.set(1.25, 0.9, 0.7);
  g.add(body);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.3, 4), lambert(PALETTE.orange));
  tail.rotation.z = Math.PI / 2;
  tail.position.set(-0.44, 0, 0);
  tail.scale.set(1, 1, 0.4);
  g.add(tail);
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lambert(PALETTE.white));
  eye.position.set(0.16, 0.08, 0.18);
  g.add(eye);
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), lambert(PALETTE.ink));
  pupil.position.set(0.19, 0.09, 0.23);
  g.add(pupil);
  return collect(g);
}

/** A circle, square and triangle. */
export function shapeSorterIcon() {
  const g = new THREE.Group();
  const circle = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 18), lambert(PALETTE.red));
  circle.rotation.x = Math.PI / 2;
  circle.position.set(-0.34, 0.18, 0);
  g.add(circle);

  const square = new THREE.Mesh(roundedBox(0.36, 0.36, 0.12, 0.05), lambert(PALETTE.blue));
  square.position.set(0.3, 0.2, 0);
  g.add(square);

  const tri = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.12, 3), lambert(PALETTE.yellow));
  tri.rotation.x = Math.PI / 2;
  tri.position.set(0, -0.28, 0);
  g.add(tri);
  return collect(g);
}

/** A little car. */
export function sillyDriveIcon() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(roundedBox(0.86, 0.34, 0.4, 0.12), lambert(PALETTE.teal));
  body.position.y = 0.04;
  g.add(body);
  const cab = new THREE.Mesh(roundedBox(0.44, 0.28, 0.36, 0.1), lambert(PALETTE.cream));
  cab.position.set(-0.04, 0.28, 0);
  g.add(cab);
  const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.12, 14);
  const wheelMat = lambert(PALETTE.ink);
  for (const x of [-0.28, 0.28]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.rotation.x = Math.PI / 2;
    w.position.set(x, -0.2, 0.2);
    g.add(w);
  }
  return collect(g);
}

/** A paint blob and a brush stroke. */
export function colorMixerIcon() {
  const g = new THREE.Group();
  const blob = new THREE.Mesh(dome(0.36, 0.28, 16), lambert(PALETTE.purple));
  blob.position.set(-0.14, -0.24, 0);
  g.add(blob);
  const splat = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), lambert(PALETTE.yellow));
  splat.position.set(0.28, 0.16, 0.05);
  splat.scale.set(1.2, 1, 0.7);
  g.add(splat);
  const drop = new THREE.Mesh(teardrop(0.13, 12), lambert(PALETTE.teal));
  drop.position.set(-0.2, 0.26, 0.05);
  drop.rotation.z = Math.PI;
  g.add(drop);
  return collect(g);
}

export const ICONS = {
  'balloon-pop': balloonPopIcon,
  fireworks: fireworksIcon,
  'memory-match': memoryMatchIcon,
  'counting-zoo': countingZooIcon,
  'fish-catch': fishCatchIcon,
  'shape-sorter': shapeSorterIcon,
  'silly-drive': sillyDriveIcon,
  'color-mixer': colorMixerIcon,
};
