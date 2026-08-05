// Animals, from primitives only.
//
// These carry more weight than anything else in the art kit: they are the
// faces of Memory Match and Counting Zoo, and if they do not read as
// characters then two games are just coloured blobs to match.
//
// The rules that make primitives read as an animal at tablet size:
//   - Eyes are enormous. Anatomically-scaled eyes vanish.
//   - Heads are oversized relative to bodies, the way toys are.
//   - The silhouette carries the species. Ears, snout and tail shape must be
//     identifiable with the colour removed.
//   - No thin features. Legs are stubby capsules, never pipes.
//
// Phase 5 ships two. Phase 8 takes it to four for Memory Match.

import * as THREE from 'three';
import { PALETTE } from './palette.js';
import { eyes, capsule, dome } from './shapes.js';

/**
 * Each builder returns { group, geometries, materials, parts } so the caller
 * can register everything with its ResourcePool and animate named parts.
 */
function assemble(build) {
  return (options = {}) => {
    const geometries = [];
    const materials = [];
    const parts = {};

    const geo = (g) => {
      geometries.push(g);
      return g;
    };
    const mat = (m) => {
      materials.push(m);
      return m;
    };

    const group = build({ geo, mat, parts, options });
    group.userData.geometries = geometries;
    group.userData.materials = materials;
    group.userData.parts = parts;

    // A shared idle: a slow breath plus an occasional blink. Applied here so
    // every animal in the arcade is alive in the same way rather than each
    // game inventing its own.
    let blinkAt = 2 + Math.random() * 3;
    group.userData.tick = (dt, t) => {
      const breath = 1 + Math.sin(t * 1.8 + group.userData.phase) * 0.022;
      group.scale.set(1 / breath, breath, 1 / breath);
      if (t > blinkAt) {
        const into = t - blinkAt;
        const lid = into < 0.12 ? 1 - into / 0.12 : Math.min((into - 0.12) / 0.12, 1);
        if (parts.eyes) parts.eyes.scale.y = Math.max(lid, 0.08);
        if (into > 0.24) blinkAt = t + 2.5 + Math.random() * 3.5;
      }
    };
    group.userData.phase = Math.random() * Math.PI * 2;

    return { group, geometries, materials, parts };
  };
}

/** Rounded, low-slung, big ears. */
export const bunny = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.cream;
  const group = new THREE.Group();

  const body = mat(new THREE.MeshLambertMaterial({ color }));
  const inner = mat(new THREE.MeshLambertMaterial({ color: PALETTE.pink }));

  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(0.42, 18, 14)), body);
  torso.scale.set(1, 0.86, 1.15);
  torso.position.y = 0.4;
  torso.castShadow = true;
  group.add(torso);

  // Head is 80% of the torso — toy proportions, not rabbit proportions.
  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.34, 18, 14)), body);
  head.position.set(0, 0.92, 0.12);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(geo(capsule(0.075, 0.34, 10)), body);
    ear.position.set(side * 0.14, 0.34, -0.03);
    ear.rotation.z = side * 0.16;
    ear.castShadow = true;
    head.add(ear);

    const lining = new THREE.Mesh(geo(capsule(0.04, 0.26, 8)), inner);
    lining.position.set(0, 0.01, 0.045);
    ear.add(lining);
  }

  const face = eyes({ radius: 0.085, spacing: 0.135, pupil: 0.045 });
  face.position.set(0, 0.06, 0.29);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  const nose = new THREE.Mesh(geo(new THREE.SphereGeometry(0.045, 10, 8)), inner);
  nose.position.set(0, -0.06, 0.33);
  nose.scale.set(1.3, 0.85, 1);
  head.add(nose);

  const tail = new THREE.Mesh(geo(new THREE.SphereGeometry(0.11, 10, 8)), body);
  tail.position.set(0, 0.44, -0.46);
  group.add(tail);

  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(geo(capsule(0.08, 0.14, 8)), body);
    foot.rotation.z = Math.PI / 2;
    foot.position.set(side * 0.2, 0.1, 0.22);
    group.add(foot);
  }

  return group;
});

/** Squat, wide, flat bill. */
export const duck = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.yellow;
  const group = new THREE.Group();

  const body = mat(new THREE.MeshLambertMaterial({ color }));
  const bill = mat(new THREE.MeshLambertMaterial({ color: PALETTE.orange }));

  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(0.44, 18, 14)), body);
  torso.scale.set(1, 0.82, 1.1);
  torso.position.y = 0.38;
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.29, 18, 14)), body);
  head.position.set(0, 0.86, 0.16);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  // A flattened box reads as a bill far better than a cone does.
  const beak = new THREE.Mesh(geo(new THREE.SphereGeometry(0.13, 12, 8)), bill);
  beak.scale.set(1.05, 0.42, 1.5);
  beak.position.set(0, -0.03, 0.27);
  head.add(beak);
  parts.beak = beak;

  const face = eyes({ radius: 0.075, spacing: 0.12, pupil: 0.04 });
  face.position.set(0, 0.08, 0.24);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  // Wings: domes lying against the body.
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(geo(dome(0.24, 0.12, 12)), body);
    wing.rotation.z = side * (Math.PI / 2) * 0.92;
    wing.position.set(side * 0.36, 0.42, 0.02);
    group.add(wing);
  }

  const tail = new THREE.Mesh(geo(dome(0.16, 0.14, 10)), body);
  tail.rotation.x = -Math.PI / 2.4;
  tail.position.set(0, 0.5, -0.42);
  group.add(tail);

  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(geo(new THREE.SphereGeometry(0.1, 10, 8)), bill);
    foot.scale.set(0.9, 0.35, 1.3);
    foot.position.set(side * 0.15, 0.04, 0.12);
    group.add(foot);
  }

  return group;
});

export const ANIMALS = { bunny, duck };

/** @param {keyof ANIMALS} name */
export function makeAnimal(name, options) {
  const builder = ANIMALS[name] ?? bunny;
  return builder(options);
}
