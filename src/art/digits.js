// Numerals 0-9, with no font.
//
// There is no web font in this project and TextGeometry needs one. Canvas
// fillText was the other option and was rejected: it produces a texture that
// blurs when a plaque is scaled, needs a separate atlas per colour, and looks
// like a sticker rather than an object.
//
// Instead each digit is a stroke SKELETON — the path a finger would take
// writing it — swept into a tube with a ball at every endpoint. That gives a
// chunky, rounded, unmistakably physical numeral that holds up at any size and
// lights like everything else in the arcade.
//
// Geometry is built once and cached for the life of the page; digits never
// change, and Counting Zoo would otherwise rebuild them every round.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TUBE_RADIUS = 0.085;
const TUBE_SEGMENTS = 8;
const CURVE_STEPS = 14;

/** Points along an ellipse arc, angles in degrees, 0 = right, CCW. */
function arc(cx, cy, rx, ry, a0, a1, steps = 12) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = THREE.MathUtils.degToRad(a0 + ((a1 - a0) * i) / steps);
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

// Each digit is a list of strokes; each stroke is a list of [x, y] points.
// Drawn in a box roughly 0.7 wide by 1.2 tall, centred on the origin, so a
// digit can be scaled by its intended height directly.
const STROKES = {
  0: [arc(0, 0, 0.3, 0.55, 90, 450, 26)],

  1: [
    [
      [-0.2, 0.3],
      [0, 0.55],
      [0, -0.55],
    ],
  ],

  2: [
    [
      ...arc(0, 0.28, 0.28, 0.27, 170, -60, 14),
      [0.2, -0.1],
      [-0.28, -0.55],
      [0.28, -0.55],
    ],
  ],

  3: [
    [
      ...arc(0, 0.28, 0.26, 0.27, 160, -80, 14),
      ...arc(0, -0.26, 0.28, 0.29, 80, -170, 14),
    ],
  ],

  4: [
    [
      [0.13, 0.55],
      [-0.3, -0.09],
      [0.3, -0.09],
    ],
    [
      [0.13, 0.55],
      [0.13, -0.55],
    ],
  ],

  5: [
    [
      [0.26, 0.55],
      [-0.24, 0.55],
      [-0.26, 0.08],
      ...arc(0, -0.22, 0.29, 0.31, 120, -150, 16),
    ],
  ],

  6: [
    [
      ...arc(0.02, 0.22, 0.28, 0.33, 60, 175, 12),
      [-0.28, -0.12],
      ...arc(0, -0.24, 0.28, 0.3, 180, -180, 20),
    ],
  ],

  7: [
    [
      [-0.28, 0.55],
      [0.28, 0.55],
      [-0.06, -0.55],
    ],
  ],

  8: [arc(0, 0.28, 0.24, 0.26, 90, 450, 20), arc(0, -0.26, 0.28, 0.29, 90, 450, 20)],

  9: [
    [
      ...arc(0, 0.26, 0.27, 0.28, 90, 450, 20),
      [0.27, 0.1],
      ...arc(-0.02, -0.22, 0.28, 0.32, 0, -120, 12),
    ],
  ],
};

const cache = new Map();

function buildDigit(value) {
  const strokes = STROKES[value];
  const parts = [];

  for (const stroke of strokes) {
    const points = stroke.map(([x, y]) => new THREE.Vector3(x, y, 0));
    if (points.length < 2) continue;

    // centripetal avoids the cusps and self-intersections a uniform
    // Catmull-Rom produces where a stroke turns sharply — visible on 2 and 7.
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
    const steps = Math.max(CURVE_STEPS, points.length * 3);
    parts.push(new THREE.TubeGeometry(curve, steps, TUBE_RADIUS, TUBE_SEGMENTS, false));

    // Balls at the ends, so a stroke terminates in a rounded cap rather than
    // an open pipe you can see down.
    for (const end of [points[0], points[points.length - 1]]) {
      const cap = new THREE.SphereGeometry(TUBE_RADIUS, TUBE_SEGMENTS, 6);
      cap.translate(end.x, end.y, end.z);
      parts.push(cap);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

/**
 * Shared geometry for one digit, 1.2 units tall. Cached for the page lifetime
 * and marked shared so neither the ResourcePool nor the teardown sweep
 * disposes it.
 */
export function digitGeometry(value) {
  // Build ALL ten on first use, not one at a time.
  //
  // Lazily caching each digit as it is first shown makes the app-lifetime
  // geometry count depend on which numbers a game happened to roll, which is
  // indistinguishable from a leak: the teardown test saw a digit appear for
  // the first time on cycle 30 and correctly reported growth. Ten small tube
  // meshes cost almost nothing, and building them together makes the cache
  // deterministic.
  if (cache.size === 0) {
    for (let d = 0; d <= 9; d++) {
      const geo = buildDigit(d);
      geo.userData.shared = true;
      cache.set(String(d), geo);
    }
  }
  return cache.get(String(value));
}

/**
 * A numeral mesh.
 * @param {number} value 0-9
 * @param {number} height world units
 * @param {THREE.Material} material
 */
export function makeDigit(value, height, material) {
  const mesh = new THREE.Mesh(digitGeometry(value), material);
  mesh.scale.setScalar(height / 1.2);
  return mesh;
}

/**
 * A multi-digit number as a Group, centred on its own origin.
 * Counting Zoo needs 10 before it needs anything larger.
 */
export function makeNumber(value, height, material) {
  const digits = String(Math.max(0, Math.floor(value))).split('');
  const group = new THREE.Group();
  const advance = height * 0.62;
  digits.forEach((d, i) => {
    const mesh = makeDigit(Number(d), height, material);
    mesh.position.x = (i - (digits.length - 1) / 2) * advance;
    group.add(mesh);
  });
  return group;
}

/** Dice-pip positions for 1..6, in a unit square centred on the origin. */
export const PIPS = {
  1: [[0, 0]],
  2: [
    [-0.25, 0.25],
    [0.25, -0.25],
  ],
  3: [
    [-0.28, 0.28],
    [0, 0],
    [0.28, -0.28],
  ],
  4: [
    [-0.25, 0.25],
    [0.25, 0.25],
    [-0.25, -0.25],
    [0.25, -0.25],
  ],
  5: [
    [-0.28, 0.28],
    [0.28, 0.28],
    [0, 0],
    [-0.28, -0.28],
    [0.28, -0.28],
  ],
  6: [
    [-0.26, 0.3],
    [0.26, 0.3],
    [-0.26, 0],
    [0.26, 0],
    [-0.26, -0.3],
    [0.26, -0.3],
  ],
};

export { STROKES, TUBE_RADIUS };
