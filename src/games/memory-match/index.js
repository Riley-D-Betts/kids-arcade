// Memory Match.
//
// Rounded cards on a table, an animal on each face. Level 0 is a single pair
// of identical animals — a guaranteed win, and the only version of this game a
// two-year-old can play.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox } from '../../art/shapes.js';
import { makeAnimal, SPECIES } from '../../art/animals.js';
import { buildBoard, gridForLevel, createTurn, isFreebieLevel, MISMATCH_HIDE_MS } from './logic.js';

export const MARKER = 'game-chunk-memory-match';

const CARD_W = 2.1;
const CARD_H = 2.6;
const GAP = 0.32;

export default {
  id: 'memory-match',
  camera: 'table',
  night: false,
  difficulty: { levels: 6 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.2 });
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 6.6, 9.6);
    camera.lookAt(0, 0.4, 0);

    const table = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(40, 40)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.grass })),
    );
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    ctx.world.add(table);

    const cardGeo = ctx.res.geo(roundedBox(CARD_W, CARD_H, 0.16, 0.18));
    const backMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.indigo }));
    const faceMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.cream }));

    let cards = [];
    let collected = [];
    let turn = null;
    let hideTimer = null;
    let mismatchStreak = 0;
    let celebrating = false;

    function clearBoard() {
      for (const c of cards) ctx.world.remove(c);
      cards = [];
      for (const c of collected) ctx.world.remove(c);
      collected = [];
    }

    function makeCard(entry, x, y) {
      // Two nested groups: the outer one carries the table tilt, the inner one
      // carries the flip. Combining both on one object means the Euler order
      // decides what "flip" means, and it stops meaning "spin about the card's
      // own axis" the moment the card is tilted.
      const card = new THREE.Group();
      card.position.set(x, 0.09, y);
      card.rotation.x = -0.72;

      const flipper = new THREE.Group();
      card.add(flipper);

      // ONE plate. The back and the face are decorations on either side of it,
      // not two slabs in the same place — coincident geometry z-fights, and
      // whichever wins is a coin flip per pixel.
      const plate = new THREE.Mesh(cardGeo, backMat);
      plate.castShadow = true;
      flipper.add(plate);

      // Face-down side: a raised emblem, so a covered card is still an object
      // rather than a blank slab.
      const emblem = new THREE.Mesh(
        ctx.res.geo(new THREE.TorusGeometry(0.4, 0.1, 8, 20)),
        faceMat,
      );
      emblem.position.z = 0.1;
      flipper.add(emblem);

      // Face-up side. Rotated 180 about Y so it faces outward once flipped.
      const face = new THREE.Group();
      face.rotation.y = Math.PI;
      flipper.add(face);

      // Clearly proud of the plate. At 0.02 of clearance the plate's own
      // rounded edge occludes it at the table's viewing angle and the card
      // just looks indigo on both sides.
      const inset = new THREE.Mesh(
        ctx.res.geo(roundedBox(CARD_W * 0.84, CARD_H * 0.84, 0.1, 0.14)),
        faceMat,
      );
      inset.position.z = 0.13;
      face.add(inset);

      const animal = makeAnimal(entry.species);
      animal.group.scale.setScalar(0.62);
      // Sits within the card's footprint. The card is tilted back, so an
      // animal placed at the geometric bottom leans out past the lower edge.
      animal.group.position.set(0, -CARD_H * 0.26, 0.26);
      animal.geometries.forEach((g) => ctx.res.geo(g));
      animal.materials.forEach((m) => ctx.res.mat(m));
      face.add(animal.group);

      card.userData = {
        entry,
        flipper,
        animal: animal.group,
        faceUp: false,
        targetFlip: 0,
        flip: 0,
        wobble: 0,
        home: card.position.clone(),
      };
      return card;
    }

    function layout(level) {
      clearBoard();
      const [cols, rows] = gridForLevel(level);
      const board = buildBoard(level, SPECIES, ctx.rng);

      const spanX = cols * CARD_W + (cols - 1) * GAP;
      const spanY = rows * CARD_H + (rows - 1) * GAP;

      board.cards.forEach((entry, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = -spanX / 2 + CARD_W / 2 + col * (CARD_W + GAP);
        const y = -spanY / 2 + CARD_H / 2 + row * (CARD_H + GAP);
        const card = makeCard(entry, x, y);
        ctx.world.add(card);
        cards.push(card);
      });

      // Scale the whole board to fit whatever the screen actually is.
      const fit = Math.min(1.35, 13 / spanX, 8.5 / spanY);
      ctx.world.scale.setScalar(fit);
      mismatchStreak = 0;
      celebrating = false;
    }

    function reveal(card) {
      card.userData.faceUp = true;
      card.userData.targetFlip = 1;
      ctx.audio.play('poof');
    }

    function hide(card) {
      card.userData.faceUp = false;
      card.userData.targetFlip = 0;
    }

    function collect(pair) {
      mismatchStreak = 0;
      ctx.audio.play('success', { step: Math.min(collected.length, 5) });
      for (const card of pair) {
        ctx.particles.sparks({
          position: card.getWorldPosition(new THREE.Vector3()),
          count: 18,
          color: [ctx.palette.yellow, ctx.palette.white],
          speed: 3.4,
          size: 0.1,
          life: 0.7,
          gravity: 0.2,
        });
        card.userData.collecting = true;
        collected.push(card);
        const i = cards.indexOf(card);
        if (i >= 0) cards.splice(i, 1);
      }
      ctx.cam.shake(0.14, 120, performance.now());

      ctx.diff.success();

      if (cards.length === 0 && !celebrating) {
        celebrating = true;
        ctx.audio.play('cheer');
        ctx.particles.burst({
          position: new THREE.Vector3(0, 2, 0),
          count: 40,
          color: ctx.toy,
          speed: 6,
          size: 0.2,
        });
        // Round boundary: the only safe moment to change level.
        ctx.timers.after(1400, () => {
          ctx.diff.commit();
          turn.reset();
          layout(ctx.diff.level);
        });
      }
    }

    function onMismatch(pair) {
      mismatchStreak++;
      // The ONLY not-quite sound in the arcade: flat, soft, never descending.
      ctx.audio.play('nudge');
      for (const card of pair) card.userData.wobble = 1;
      if (mismatchStreak >= 3) {
        ctx.diff.struggle();
        mismatchStreak = 0;
      }
      hideTimer = ctx.timers.after(MISMATCH_HIDE_MS, () => {
        hideTimer = null;
        for (const c of turn.resolve()) hide(c);
      });
    }

    turn = createTurn({ onMatch: collect, onMismatch, onReveal: reveal });
    layout(ctx.diff.level);

    ctx.input.onTap((e) => {
      if (celebrating) return;
      const hit = ctx.picking.pick(e.x, e.y, cards, 70);

      if (turn.comparing) {
        // A third tap dismisses the mismatch immediately rather than being
        // queued — a queued tap firing after the reset reads to a child as the
        // board moving by itself.
        if (hideTimer) ctx.timers.cancel(hideTimer);
        hideTimer = null;
        for (const c of turn.resolve()) hide(c);
        if (hit) hit.userData.wobble = 0.6;
        return;
      }

      if (!hit) return;
      if (hit.userData.faceUp) {
        // Acknowledge, so no touch is ever silently ignored.
        hit.userData.wobble = 0.5;
        return;
      }
      turn.flip(hit);
    });

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);

        for (const card of [...cards, ...collected]) {
          const d = card.userData;
          d.flip += (d.targetFlip - d.flip) * Math.min(1, dt * 9);
          d.flipper.rotation.y = d.flip * Math.PI;
          // A lift toward the camera while flipping, so it reads as picked up
          // rather than spun in place.
          card.position.y = d.home.y + Math.sin(d.flip * Math.PI) * 0.55;

          if (d.wobble > 0) {
            d.wobble = Math.max(0, d.wobble - dt * 3);
            card.rotation.z = Math.sin(t * 34) * 0.08 * d.wobble;
          } else {
            card.rotation.z = 0;
          }

          if (d.collecting) {
            // Float up to a collected row along the top: a numeral-free
            // progress bar a pre-reader can read at a glance.
            const idx = collected.indexOf(card);
            const target = new THREE.Vector3(-5.4 + idx * 1.35, 0.4, -5.6);
            card.position.lerp(target, Math.min(1, dt * 4));
            card.scale.lerp(new THREE.Vector3(0.55, 0.55, 0.55), Math.min(1, dt * 4));
            card.rotation.y += dt * 1.6;
          }

          d.animal.userData.tick?.(dt, t + d.entry.slot);
        }
      },
    };
  },
};
