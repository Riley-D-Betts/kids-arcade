// Primitive builders shared by every game.
//
// The house style is Duplo: fat, rounded, generously proportioned, no thin
// features. Thin geometry reads as fragile and disappears at a distance on a
// small screen; a child should be able to name every shape on screen from
// across a room.

import * as THREE from 'three';

/**
 * A box with rounded edges, built by extruding a rounded rectangle.
 *
 * Not a plain BoxGeometry: sharp 90-degree edges catch a hard specular line
 * and read as brittle plastic, where a 0.08-unit round reads as a toy.
 */
export function roundedBox(width, height, depth, radius = 0.08, seg = 3) {
  const r = Math.min(radius, width / 2 - 0.001, height / 2 - 0.001);
  const shape = new THREE.Shape();
  const w = width / 2 - r;
  const h = height / 2 - r;

  shape.moveTo(-w, -h - r);
  shape.lineTo(w, -h - r);
  shape.absarc(w, -h, r, -Math.PI / 2, 0);
  shape.lineTo(w + r, h);
  shape.absarc(w, h, r, 0, Math.PI / 2);
  shape.lineTo(-w, h + r);
  shape.absarc(-w, h, r, Math.PI / 2, Math.PI);
  shape.lineTo(-w - r, -h);
  shape.absarc(-w, -h, r, Math.PI, Math.PI * 1.5);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - radius, 0.001),
    bevelEnabled: true,
    bevelThickness: radius / 2,
    bevelSize: radius / 2,
    bevelSegments: seg,
    curveSegments: seg + 2,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * An invisible sphere used as a pick proxy.
 *
 * Attach one to anything a child has to hit. It keeps the hit area generous
 * and, more importantly, independent of the visible art — so a balloon can be
 * made smaller as difficulty rises without the target becoming unfair, and a
 * thin object (a net handle, a card edge) can still be grabbed.
 */
export function hitSphere(radius) {
  const geo = new THREE.SphereGeometry(radius, 6, 4);
  const mat = new THREE.MeshBasicMaterial({ visible: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.isHitProxy = true;
  return mesh;
}

/**
 * A teardrop: a sphere squashed on Y and pinched at the bottom. The base shape
 * for balloons, and for any body that wants to read as soft and inflated.
 */
export function teardrop(radius, seg = 20) {
  const geo = new THREE.SphereGeometry(radius, seg, Math.max(8, Math.round(seg * 0.7)));
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Pinch increasingly toward the bottom pole.
    const t = THREE.MathUtils.clamp((-v.y / radius + 1) / 2, 0, 1);
    const pinch = 1 - Math.pow(t, 3) * 0.72;
    v.x *= pinch;
    v.z *= pinch;
    v.y *= 1.18;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** A flattened dome, for hills, shells, and anything sitting on a surface. */
export function dome(radius, height, seg = 20) {
  const geo = new THREE.SphereGeometry(radius, seg, Math.max(6, seg / 2), 0, Math.PI * 2, 0, Math.PI / 2);
  geo.scale(1, height / radius, 1);
  return geo;
}

/**
 * A capsule — the workhorse for limbs, bodies and anything that should read as
 * a soft cylinder rather than a pipe.
 */
export function capsule(radius, length, seg = 12) {
  return new THREE.CapsuleGeometry(radius, length, Math.max(2, seg / 4), seg);
}

/**
 * A pair of cartoon eyes as a Group, positioned in the caller's local space.
 *
 * Eyes are what make procedural primitives read as a character rather than a
 * pile of shapes. They are deliberately large: at the size these render on a
 * tablet, anatomically-scaled eyes vanish.
 */
export function eyes({ radius = 0.12, spacing = 0.26, pupil = 0.06, look = 0 } = {}) {
  const group = new THREE.Group();
  const whiteGeo = new THREE.SphereGeometry(radius, 14, 10);
  const pupilGeo = new THREE.SphereGeometry(pupil, 10, 8);
  const whiteMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshLambertMaterial({ color: 0x2e3440 });

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(whiteGeo, whiteMat);
    eye.position.set(side * spacing, 0, 0);
    const p = new THREE.Mesh(pupilGeo, pupilMat);
    // Pupils sit proud of the sphere so they never z-fight with it.
    p.position.set(look * radius * 0.4, 0, radius * 0.72);
    eye.add(p);
    eye.userData.pupil = p;
    group.add(eye);
  }

  group.userData.geometries = [whiteGeo, pupilGeo];
  group.userData.materials = [whiteMat, pupilMat];
  /** Point both pupils left (-1) to right (+1). */
  group.userData.look = (amount) => {
    for (const eye of group.children) {
      eye.userData.pupil.position.x = THREE.MathUtils.clamp(amount, -1, 1) * radius * 0.4;
    }
  };
  return group;
}

/**
 * Squash-and-stretch applied to an object's scale, preserving volume.
 * @param {number} amount 0 = rest, positive = squashed flat, negative = stretched
 */
export function squash(object, amount) {
  const a = THREE.MathUtils.clamp(amount, -0.9, 0.9);
  const y = 1 - a;
  const xz = 1 / Math.sqrt(y);
  object.scale.set(xz, y, xz);
}
