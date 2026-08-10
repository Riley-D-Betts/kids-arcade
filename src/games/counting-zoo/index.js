// Counting Zoo.
//
// Animals hop into a paddock; plaques below show numerals. Level 0 shows one
// plaque — the right one — so every tap is correct, and the game a two-year-old
// actually plays is the count-along: tap each animal, it hops, a pip lights,
// and the next note of the scale sounds.
//
// A wrong tap never subtracts. The correct plaque grows and sparkles, the
// others quietly shrink, and the round always ends correct.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox } from '../../art/shapes.js';
import { makeDigit, PIPS } from '../../art/digits.js';
import { makeAnimal, SPECIES } from '../../art/animals.js';
import { buildRound, animalLayout, createCountAlong, isGivenLevel } from './logic.js';

export const MARKER = 'game-chunk-counting-zoo';

const PLAQUE = 1.9;

export default {
  id: 'counting-zoo',
  camera: 'table',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.24 });
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 7.4, 11.5);
    camera.lookAt(0, 0.8, -0.6);

    const ground = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(40, 40)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.grass })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ctx.world.add(ground);

    const plaqueGeo = ctx.res.geo(roundedBox(PLAQUE, PLAQUE, 0.3, 0.28));
    const digitMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.white }));
    const pipGeo = ctx.res.geo(new THREE.SphereGeometry(0.12, 10, 8));

    let animals = [];
    let plaques = [];
    let round = null;
    let countAlong = null;
    let settled = false;

    function clear() {
      for (const a of animals) ctx.world.remove(a.group);
      animals = [];
      for (const p of plaques) ctx.world.remove(p);
      plaques = [];
    }

    function makePlaque(value, x, showPips) {
      const group = new THREE.Group();
      group.position.set(x, 0.95, 3.4);
      group.rotation.x = -0.34;

      const plate = new THREE.Mesh(
        plaqueGeo,
        ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.rng.pick(ctx.toy) })),
      );
      plate.castShadow = true;
      group.add(plate);

      const digit = makeDigit(value, showPips ? 0.95 : 1.25, digitMat);
      digit.position.set(0, showPips ? 0.28 : 0, 0.17);
      group.add(digit);

      // Dice pips under the numeral. This is the dot-to-numeral bridge, and it
      // is what lets a child who cannot read a "3" still answer correctly.
      if (showPips && PIPS[value]) {
        for (const [px, py] of PIPS[value]) {
          const pip = new THREE.Mesh(pipGeo, digitMat);
          pip.position.set(px * 0.9, -0.45 + py * 0.35, 0.17);
          group.add(pip);
        }
      }

      group.userData = { value, baseScale: 1, target: 1 };
      return group;
    }

    function newRound() {
      clear();
      settled = false;
      round = buildRound(ctx.diff.level, ctx.rng);
      countAlong = createCountAlong(round.answer);

      // One species, one colour. A mixed group invites "how many ducks?" and
      // destroys the question the game is actually asking.
      const species = ctx.rng.pick(SPECIES);
      const spots = animalLayout(round.answer, round.knobs.arrangement, ctx.rng);

      spots.forEach((spot, i) => {
        const a = makeAnimal(species);
        a.group.position.set(spot.x * 7, 0, spot.z * 7 - 1.2);
        a.group.scale.setScalar(1.15);
        a.geometries.forEach((g) => ctx.res.geo(g));
        a.materials.forEach((m) => ctx.res.mat(m));
        a.group.userData.index = i;
        a.group.userData.hop = 0;
        ctx.world.add(a.group);
        animals.push(a);
      });

      const n = round.choices.length;
      const spanX = n * PLAQUE + (n - 1) * 0.55;
      round.choices.forEach((value, i) => {
        const x = -spanX / 2 + PLAQUE / 2 + i * (PLAQUE + 0.55);
        const p = makePlaque(value, x, round.knobs.pipsVisible);
        ctx.world.add(p);
        plaques.push(p);
      });

      // Demonstrate the mechanic once, automatically, so a child who has never
      // seen it still knows the animals are touchable.
      ctx.timers.after(700, () => {
        if (animals[0]) bounce(animals[0], 0);
      });
    }

    function bounce(animal, ordinal) {
      animal.group.userData.hop = 1;
      ctx.audio.play('chime', { step: Math.min(ordinal, 7) });
      ctx.particles.sparks({
        position: animal.group.position.clone().setY(1.4),
        count: 8,
        color: [ctx.palette.yellow, ctx.palette.white],
        speed: 2.4,
        size: 0.09,
        life: 0.5,
        gravity: 0.2,
      });
    }

    function celebrate(correctPlaque) {
      settled = true;
      correctPlaque.userData.target = 1.28;
      for (const p of plaques) {
        // Quietly shrink, never dim, never remove. A plaque that darkens and
        // disappears is the most legible "you were wrong" signal a toddler
        // knows, and they learn it faster than any rule of the game.
        if (p !== correctPlaque) p.userData.target = 0.82;
      }

      ctx.audio.play('success', { step: Math.min(round.answer, 5) });
      ctx.particles.burst({
        position: correctPlaque.position.clone(),
        count: 26,
        color: ctx.toy,
        speed: 4.5,
        size: 0.17,
      });
      ctx.cam.shake(0.16, 130, performance.now());

      // The count-along parade runs on every round end, right or wrong, so the
      // answer is always shown rather than merely marked.
      animals.forEach((a, i) => {
        ctx.timers.after(180 + i * 190, () => bounce(a, i));
      });

      ctx.timers.after(900 + animals.length * 190, () => {
        ctx.diff.commit();
        newRound();
      });
    }

    ctx.input.onTap((e) => {
      if (settled) return;

      const plaque = ctx.picking.pick(e.x, e.y, plaques, 60);
      if (plaque) {
        const correct = plaques.find((p) => p.userData.value === round.answer);
        if (plaque.userData.value === round.answer) {
          ctx.diff.success();
        } else {
          // No wrong-answer sound at all. The nudge acknowledges the touch,
          // then attention moves to the right answer.
          ctx.audio.play('nudge');
          ctx.diff.struggle();
        }
        celebrate(correct);
        return;
      }

      const animalGroups = animals.map((a) => a.group);
      const hit = ctx.picking.pick(e.x, e.y, animalGroups, 70);
      if (hit) {
        const ordinal = countAlong.tap(hit.userData.index);
        if (ordinal !== null) bounce(animals[hit.userData.index], ordinal - 1);
        else hit.userData.hop = 0.6; // already counted: acknowledge anyway
        return;
      }

      ctx.audio.play('poof');
    });

    newRound();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);

        for (const a of animals) {
          const d = a.group.userData;
          if (d.hop > 0) {
            d.hop = Math.max(0, d.hop - dt * 2.2);
            a.group.position.y = Math.sin((1 - d.hop) * Math.PI) * 0.85;
          } else {
            a.group.position.y = 0;
          }
          a.group.userData.tick?.(dt, t + d.index * 0.6);
        }

        for (const p of plaques) {
          const s = p.scale.x;
          p.scale.setScalar(s + (p.userData.target - s) * Math.min(1, dt * 8));
        }
      },
    };
  },
};
