// A scene that shows the whole art kit at once, so Phase 5 can be judged by
// eye rather than by assertion. Mounted like any other game.
//
// Deleted in Phase 10, or kept behind ?debug=1 if it stays useful.

import * as THREE from 'three';
import { PALETTE, TOY } from '../art/palette.js';
import { applyStandardRig } from '../art/lighting.js';
import { createCamera } from '../art/camera-rig.js';
import { roundedBox, teardrop, dome } from '../art/shapes.js';
import { makeDigit } from '../art/digits.js';
import { makeAnimal } from '../art/animals.js';
import { createParticles } from './particles.js';
import { createCameraFx } from './camera-fx.js';

export const artBench = {
  id: 'art-bench',
  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res);
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 7.4, 13.5);
    camera.lookAt(0, 1.0, -1.2);

    const mat = (color) => ctx.res.mat(new THREE.MeshLambertMaterial({ color }));

    // Ground
    const ground = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(40, 48)),
      mat(PALETTE.grass),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ctx.world.add(ground);

    // Row 1: the toy palette as rounded boxes. Checks for colour clipping —
    // if the key light is too strong, red loses its red channel first and
    // drifts orange-white.
    TOY.forEach((color, i) => {
      const box = new THREE.Mesh(ctx.res.geo(roundedBox(0.8, 0.8, 0.8, 0.12)), mat(color));
      box.position.set((i - (TOY.length - 1) / 2) * 1.15, 0.6, -4.6);
      box.castShadow = true;
      ctx.world.add(box);
    });

    // Row 2: digits 0-9. Must be legible and chunky at this size.
    const digitMat = mat(PALETTE.white);
    for (let d = 0; d <= 9; d++) {
      const plaque = new THREE.Mesh(
        ctx.res.geo(roundedBox(0.86, 0.86, 0.22, 0.16)),
        mat(TOY[d % TOY.length]),
      );
      plaque.position.set((d - 4.5) * 1.05, 0.9, -2.2);
      plaque.castShadow = true;
      ctx.world.add(plaque);

      const digit = makeDigit(d, 0.62, digitMat);
      digit.position.z = 0.13;
      plaque.add(digit);
    }

    // Row 3: shape vocabulary.
    const balloon = new THREE.Mesh(ctx.res.geo(teardrop(0.5)), mat(PALETTE.red));
    balloon.position.set(-3.6, 1.05, 0.4);
    balloon.castShadow = true;
    ctx.world.add(balloon);

    const hill = new THREE.Mesh(ctx.res.geo(dome(0.7, 0.45, 18)), mat(PALETTE.lime));
    hill.position.set(-1.9, 0.02, 0.5);
    hill.castShadow = true;
    ctx.world.add(hill);

    // The animals. This is the gate: if these do not read as cute to somebody
    // who is not the author, stop and reconsider before six games depend on
    // them.
    const bunny = makeAnimal('bunny');
    bunny.group.position.set(0.4, 0, 0.6);
    bunny.group.scale.setScalar(1.5);
    ctx.world.add(bunny.group);
    bunny.geometries.forEach((g) => ctx.res.geo(g));
    bunny.materials.forEach((m) => ctx.res.mat(m));

    const duck = makeAnimal('duck');
    duck.group.position.set(2.9, 0, 0.6);
    duck.group.scale.setScalar(1.5);
    ctx.world.add(duck.group);
    duck.geometries.forEach((g) => ctx.res.geo(g));
    duck.materials.forEach((m) => ctx.res.mat(m));

    // Particles
    const particles = createParticles({ quality: ctx.quality, res: ctx.res });
    ctx.scene.add(particles.group);
    const cam = createCameraFx({ world: ctx.world });

    ctx.input.onPress((e) => {
      const point = ctx.picking.planeY(e.x, e.y, 1.2) ?? new THREE.Vector3(0, 1.5, 0);
      particles.burst({ position: point, count: 26, color: TOY, speed: 5, size: 0.17 });
      particles.sparks({
        position: point,
        count: 60,
        color: [PALETTE.yellow, PALETTE.white, PALETTE.orange],
        speed: 6,
        size: 0.12,
        life: 0.7,
        gravity: 0.35,
      });
      ctx.audio.play('pop');
      cam.shake(0.25, 130, performance.now());
    });

    // A full-budget burst on a timer, to confirm the frame rate holds at DPR 2
    // with the pool saturated.
    const bigBurst = () => {
      particles.sparks({
        position: new THREE.Vector3(0, 3.2, -1),
        count: Math.min(ctx.quality.particleBudget, 1200),
        color: [PALETTE.yellow, PALETTE.pink, PALETTE.teal, PALETTE.white],
        speed: 9,
        size: 0.1,
        life: 1.1,
        gravity: 0.5,
      });
    };
    ctx.timers.after(120, bigBurst);
    ctx.timers.every(2600, bigBurst);

    return {
      camera,
      particles,
      update(dt, t) {
        particles.update(dt);
        cam.update(dt);
        bunny.group.userData.tick(dt, t);
        duck.group.userData.tick(dt, t + 1.3);
      },
    };
  },
};
