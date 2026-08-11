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

/** Pointy ears, long tail. */
export const cat = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.orange;
  const group = new THREE.Group();

  const body = mat(new THREE.MeshLambertMaterial({ color }));
  const dark = mat(new THREE.MeshLambertMaterial({ color: PALETTE.ink }));
  const pinkMat = mat(new THREE.MeshLambertMaterial({ color: PALETTE.pink }));

  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(0.4, 18, 14)), body);
  torso.scale.set(1, 0.9, 1.05);
  torso.position.y = 0.4;
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.32, 18, 14)), body);
  head.position.set(0, 0.92, 0.1);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  // Triangular ears — the whole silhouette rests on these.
  const earGeo = geo(new THREE.ConeGeometry(0.14, 0.24, 4));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, body);
    ear.position.set(side * 0.19, 0.28, -0.02);
    ear.rotation.z = side * 0.22;
    ear.rotation.y = Math.PI / 4;
    head.add(ear);
  }

  const face = eyes({ radius: 0.08, spacing: 0.125, pupil: 0.042 });
  face.position.set(0, 0.05, 0.27);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  const nose = new THREE.Mesh(geo(new THREE.ConeGeometry(0.045, 0.05, 3)), pinkMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.07, 0.31);
  head.add(nose);

  // A curled-up tail, from a torus arc.
  const tail = new THREE.Mesh(
    geo(new THREE.TorusGeometry(0.22, 0.055, 8, 16, Math.PI * 1.3)),
    body,
  );
  tail.position.set(0.3, 0.52, -0.36);
  tail.rotation.set(0.4, 0.5, 1.1);
  group.add(tail);

  for (const side of [-1, 1]) {
    const paw = new THREE.Mesh(geo(new THREE.SphereGeometry(0.09, 10, 8)), body);
    paw.position.set(side * 0.17, 0.08, 0.24);
    group.add(paw);
  }

  const collar = new THREE.Mesh(geo(new THREE.TorusGeometry(0.2, 0.035, 8, 16)), dark);
  collar.rotation.x = Math.PI / 2.3;
  collar.position.set(0, 0.68, 0.06);
  group.add(collar);

  return group;
});

/** Round ears, heavy build, muzzle. */
export const bear = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.brown;
  const group = new THREE.Group();

  const body = mat(new THREE.MeshLambertMaterial({ color }));
  const muzzleMat = mat(new THREE.MeshLambertMaterial({ color: PALETTE.cream }));
  const dark = mat(new THREE.MeshLambertMaterial({ color: PALETTE.ink }));

  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(0.46, 18, 14)), body);
  torso.scale.set(1, 0.92, 1);
  torso.position.y = 0.42;
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.34, 18, 14)), body);
  head.position.set(0, 0.98, 0.06);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  // Small round ears sitting high — the one feature that separates a bear
  // silhouette from every other round animal.
  const earGeo = geo(new THREE.SphereGeometry(0.12, 12, 10));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, body);
    ear.position.set(side * 0.25, 0.26, -0.04);
    ear.scale.set(1, 1, 0.6);
    head.add(ear);
  }

  const muzzle = new THREE.Mesh(geo(new THREE.SphereGeometry(0.16, 14, 12)), muzzleMat);
  muzzle.scale.set(1.1, 0.8, 0.9);
  muzzle.position.set(0, -0.08, 0.25);
  head.add(muzzle);

  const nose = new THREE.Mesh(geo(new THREE.SphereGeometry(0.055, 10, 8)), dark);
  nose.scale.set(1.3, 0.9, 1);
  nose.position.set(0, 0.02, 0.15);
  muzzle.add(nose);

  const face = eyes({ radius: 0.075, spacing: 0.13, pupil: 0.04 });
  face.position.set(0, 0.09, 0.28);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(geo(capsule(0.11, 0.16, 10)), body);
    arm.rotation.z = side * 0.5;
    arm.position.set(side * 0.42, 0.44, 0.1);
    group.add(arm);

    const foot = new THREE.Mesh(geo(new THREE.SphereGeometry(0.13, 10, 8)), body);
    foot.scale.set(1, 0.7, 1.2);
    foot.position.set(side * 0.2, 0.08, 0.18);
    group.add(foot);
  }

  return group;
});


/** Round, snout, curly tail. */
export const pig = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.pink;
  const group = new THREE.Group();
  const body = mat(new THREE.MeshLambertMaterial({ color }));
  const dark = mat(new THREE.MeshLambertMaterial({ color: 0xd94f86 }));

  const torso = new THREE.Mesh(geo(new THREE.SphereGeometry(0.44, 18, 14)), body);
  torso.scale.set(1.1, 0.88, 1);
  torso.position.y = 0.42;
  torso.castShadow = true;
  group.add(torso);

  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.3, 18, 14)), body);
  head.position.set(0, 0.88, 0.18);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  // The snout is the whole silhouette. Without it this is just a round animal.
  const snout = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.13, 0.15, 0.16, 12)), dark);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, -0.05, 0.29);
  head.add(snout);

  const earGeo = geo(new THREE.ConeGeometry(0.1, 0.16, 3));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, body);
    ear.position.set(side * 0.19, 0.24, 0.02);
    ear.rotation.set(0.5, 0, side * 0.3);
    head.add(ear);
  }

  const face = eyes({ radius: 0.07, spacing: 0.13, pupil: 0.038 });
  face.position.set(0, 0.09, 0.25);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  const tail = new THREE.Mesh(geo(new THREE.TorusGeometry(0.1, 0.035, 6, 12, Math.PI * 1.6)), body);
  tail.position.set(0, 0.52, -0.5);
  tail.rotation.set(0, Math.PI / 2, 0.5);
  group.add(tail);

  for (const side of [-1, 1]) {
    for (const front of [0.22, -0.18]) {
      const leg = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.09, 0.09, 0.22, 8)), body);
      leg.position.set(side * 0.22, 0.11, front);
      group.add(leg);
    }
  }
  return group;
});

/** Fluffy, dark face, stubby legs. */
export const sheep = assemble(({ geo, mat, parts, options }) => {
  const color = options.color ?? PALETTE.cream;
  const group = new THREE.Group();
  const wool = mat(new THREE.MeshLambertMaterial({ color }));
  const dark = mat(new THREE.MeshLambertMaterial({ color: 0x4a4a55 }));

  // The fleece is a cluster of lumps, not one sphere — that is what reads as
  // wool at this size.
  const lumpGeo = geo(new THREE.SphereGeometry(0.26, 12, 10));
  const torso = new THREE.Group();
  torso.position.y = 0.5;
  for (const [lx, ly, lz] of [
    [0, 0, 0], [0.3, 0.06, 0], [-0.3, 0.06, 0],
    [0, 0.05, 0.28], [0, 0.05, -0.28], [0, 0.26, 0],
  ]) {
    const lump = new THREE.Mesh(lumpGeo, wool);
    lump.position.set(lx, ly, lz);
    lump.castShadow = true;
    torso.add(lump);
  }
  group.add(torso);

  const head = new THREE.Mesh(geo(new THREE.SphereGeometry(0.22, 16, 12)), dark);
  head.scale.set(1, 1.15, 1.1);
  head.position.set(0, 0.82, 0.42);
  head.castShadow = true;
  group.add(head);
  parts.head = head;

  const earGeo = geo(new THREE.SphereGeometry(0.09, 10, 8));
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, dark);
    ear.scale.set(1.5, 0.5, 0.7);
    ear.position.set(side * 0.24, 0.06, -0.02);
    head.add(ear);
  }

  const face = eyes({ radius: 0.065, spacing: 0.11, pupil: 0.035 });
  face.position.set(0, 0.04, 0.19);
  head.add(face);
  parts.eyes = face;
  for (const g of face.userData.geometries) geo(g);
  for (const m of face.userData.materials) mat(m);

  for (const side of [-1, 1]) {
    for (const front of [0.2, -0.2]) {
      const leg = new THREE.Mesh(geo(new THREE.CylinderGeometry(0.06, 0.06, 0.3, 8)), dark);
      leg.position.set(side * 0.2, 0.15, front);
      group.add(leg);
    }
  }
  return group;
});

export const ANIMALS = { bunny, duck, cat, bear, pig, sheep };

/** The four species Memory Match pairs from. Order is stable for tests. */
export const SPECIES = ['bunny', 'duck', 'cat', 'bear', 'pig', 'sheep'];

/** @param {keyof ANIMALS} name */
export function makeAnimal(name, options) {
  const builder = ANIMALS[name] ?? bunny;
  return builder(options);
}
