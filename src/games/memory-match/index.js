// Memory Match.
//
// Rounded cards on a table, an animal on each face. Level 0 is a single pair
// of identical animals — a guaranteed win, and the only version of this game a
// two-year-old can play.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { buildEnvironment, scatterProps } from '../../art/environment.js';
import { roundedBox } from '../../art/shapes.js';
import { makeAnimal, SPECIES } from '../../art/animals.js';
import { pop, nudgeShake, collectTo, celebrate, missPuff } from '../../engine/juice.js';
import { buildBoard, gridForLevel, createTurn, isFreebieLevel, MISMATCH_HIDE_MS } from './logic.js';

export const MARKER = 'game-chunk-memory-match';

const CARD_W = 2.1;
const CARD_H = 2.6;
const GAP = 0.32;

/** How far a resting card leans back toward the table. */
const TILT = -0.72;

// The flip, and the share of it spent winding up before anything rotates. The
// wind-up is the whole difference between a card being turned over and a card
// swapping its texture.
const FLIP_MS = 460;
const ANTICIPATION = 0.26;

// A matched pair holds its place before flying to the collected row. The second
// card is still mid-flip at the moment the match is detected, and a pair that
// leaves before the child has seen both animals teaches nothing.
const HOLD_MS = 480;
const FLIGHT_MS = 620;

/** Collected cards shrink to this once they land in the row. */
const COLLECTED_SCALE = 0.55;

// Nothing touched for this long and ONE face-down card gives a small wave. The
// card is chosen at random every time so it can never be read as a hint — it
// is an invitation to touch something, not an answer.
const IDLE_HINT_S = 6;
const HINT_GAP_S = 2.4;

// Long enough for the last pair of a cleared board to fly, land and settle
// before the board is rebuilt underneath it.
const ROUND_MS = 1700;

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

    buildEnvironment(ctx, 'playroom');

    const cardGeo = ctx.res.geo(roundedBox(CARD_W, CARD_H, 0.16, 0.18));
    // One emblem and one inset for the whole game rather than one per card.
    // layout() runs again on every level change, and per-card geometry would
    // pile up in the pool for as long as the child keeps playing.
    const emblemGeo = ctx.res.geo(new THREE.TorusGeometry(0.4, 0.1, 8, 20));
    const insetGeo = ctx.res.geo(roundedBox(CARD_W * 0.84, CARD_H * 0.84, 0.1, 0.14));
    const backMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.indigo }));
    const faceMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.cream }));

    // --- the room ----------------------------------------------------------
    //
    // A few soft toys around the edge of the mat. Without them the playroom is
    // a mat on grass; with them it reads as a corner of a room the cards have
    // been laid out in.
    //
    // They hang off their own group because the BOARD is rescaled to fit the
    // screen at every grid size. Props carried along by that scale would crowd
    // the cards at eight pairs and drift out of frame at one; this group takes
    // the inverse, so the ring stays exactly where it was placed.
    const propRing = new THREE.Group();
    ctx.world.add(propRing);

    if (ctx.quality.decor) {
      const blockGeo = ctx.res.geo(roundedBox(0.86, 0.86, 0.86, 0.14));
      const ballGeo = ctx.res.geo(
        new THREE.SphereGeometry(0.5, ctx.quality.seg(16), ctx.quality.seg(12)),
      );
      const props = scatterProps(ctx, {
        count: 12,
        // Outside the largest board AND the collected row behind it. A toy must
        // never be something a child has to look past to see a card.
        inner: 10,
        outer: 14,
        y: 0,
        build: (i) => {
          const group = new THREE.Group();
          // Shared app-lifetime materials: deliberately NOT registered.
          const color = ctx.toy[i % ctx.toy.length];
          if (i % 2 === 0) {
            // roundedBox bevels outward, so a 0.86 block stands a round 1.0
            // tall; half of that puts it exactly on the mat.
            const lower = new THREE.Mesh(blockGeo, ctx.shared.toyMaterial({ color }));
            lower.position.y = 0.5;
            lower.castShadow = true;
            group.add(lower);

            // A second block, slightly off-square. A stack a child could have
            // built reads as a toy; a perfectly aligned one reads as scenery.
            const upper = new THREE.Mesh(
              blockGeo,
              ctx.shared.toyMaterial({ color: ctx.toy[(i + 3) % ctx.toy.length] }),
            );
            upper.position.y = 1.38;
            upper.rotation.y = ctx.rng.range(-0.5, 0.5);
            upper.scale.setScalar(0.8);
            upper.castShadow = true;
            group.add(upper);
          } else {
            const ball = new THREE.Mesh(ballGeo, ctx.shared.toyMaterial({ color }));
            ball.position.y = 0.5;
            ball.castShadow = true;
            group.add(ball);
          }
          return group;
        },
      });
      for (const prop of props) {
        // scatterProps rings its props around z = -6, which suits the games
        // whose camera looks at a horizon. This one looks down at the middle of
        // the mat, so bring the ring back over the mat's own centre.
        prop.position.z += 6;
        propRing.add(prop);
      }
    }

    let cards = [];
    let collected = [];
    let turn = null;
    let hideTimer = null;
    let mismatchStreak = 0;
    let celebrating = false;
    /** Timer ids for pairs waiting to fly, so a level change can cancel them. */
    const pendingFlights = new Set();

    // The collected row, recomputed from the board's real bounds every layout.
    let row = { z: -4, y: 0.45, spacing: 1.3, perRow: 4, depth: 1.6, total: 2 };

    // Game seconds, for the idle "notice me" wave.
    let lastTouchAt = ctx.clock.time;
    let nextHintAt = 0;

    function clearBoard() {
      for (const id of pendingFlights) ctx.timers.cancel(id);
      pendingFlights.clear();

      for (const c of cards) releaseCard(c);
      cards = [];
      for (const c of collected) releaseCard(c);
      collected = [];
    }

    /** Stop anything still animating a card and take it out of the world. */
    function releaseCard(card) {
      const d = card.userData;
      d.flipTween?.cancel();
      d.flipTween = null;
      if (d.pop) d.pop.cancelled = true;
      ctx.world.remove(card);
      // Idempotent: disposing twice throws in three, and a card can be
      // released by both a collect and a board rebuild.
      for (const item of d.owned ?? []) item.dispose();
      d.owned = null;
    }

    function makeCard(entry, x, y) {
      // Two nested groups: the outer one carries the table tilt, the inner one
      // carries the flip. Combining both on one object means the Euler order
      // decides what "flip" means, and it stops meaning "spin about the card's
      // own axis" the moment the card is tilted.
      const card = new THREE.Group();
      card.position.set(x, 0.09, y);
      card.rotation.x = TILT;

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
      const emblem = new THREE.Mesh(emblemGeo, faceMat);
      emblem.position.z = 0.1;
      flipper.add(emblem);

      // Face-up side. Rotated 180 about Y so it faces outward once flipped.
      const face = new THREE.Group();
      face.rotation.y = Math.PI;
      flipper.add(face);

      // Clearly proud of the plate. At 0.02 of clearance the plate's own
      // rounded edge occludes it at the table's viewing angle and the card
      // just looks indigo on both sides.
      const inset = new THREE.Mesh(insetGeo, faceMat);
      inset.position.z = 0.13;
      face.add(inset);

      const animal = makeAnimal(entry.species);
      animal.group.scale.setScalar(0.62);
      // Sits within the card's footprint. The card is tilted back, so an
      // animal placed at the geometric bottom leans out past the lower edge.
      animal.group.position.set(0, -CARD_H * 0.26, 0.26);
      // Registered so a teardown mid-round frees them, AND tracked so a round
      // rebuild frees them immediately. layout() runs at every round boundary
      // and builds fresh animals each time, so registration alone would grow
      // the GPU footprint for the whole session — the pool only empties when
      // the game is left.
      animal.geometries.forEach((g) => ctx.res.geo(g));
      animal.materials.forEach((m) => ctx.res.mat(m));
      const owned = [...animal.geometries, ...animal.materials];
      face.add(animal.group);

      // The pair id goes on the GROUP, not only in userData.
      //
      // createTurn decides a match with `first.pair === second.pair`, and what
      // it is handed is this THREE.Group. Leaving the id only at
      // card.userData.entry.pair makes both sides undefined, and
      // `undefined === undefined` is true — so every two cards matched, the
      // mismatch path was unreachable dead code, and levels 1-5 were not a
      // memory game at all. The unit tests missed it because they pass plain
      // { pair, id } doubles rather than the objects the game really uses.
      card.pair = entry.pair;
      card.userData = {
        entry,
        owned,
        flipper,
        animal: animal.group,
        faceUp: false,
        flip: 0, // 0 face-down, 1 face-up
        antic: 0, // the flip's wind-up, 0..1
        wiggle: 0, // the idle "notice me" wave, 1 down to 0
        flying: false, // true once collectTo owns this card's transform
        flipTween: null,
        pop: null,
        // Every card breathes on its own offset, so the board reads as a set
        // of separate objects rather than one rigid sheet.
        phase: ctx.rng.range(0, Math.PI * 2),
        home: card.position.clone(),
      };
      return card;
    }

    /**
     * Where the nth collected card sits.
     *
     * Derived from the board's own bounds rather than fixed numbers: at 8 pairs
     * a hard-coded row lands on top of the board and runs off the side of the
     * screen. Slots are stable for the whole level because the total is known
     * up front, so a card that has landed never has to shuffle along.
     */
    function rowSlot(index) {
      const line = Math.floor(index / row.perRow);
      const col = index % row.perRow;
      const inLine = Math.min(row.perRow, row.total - line * row.perRow);
      return new THREE.Vector3(
        (col - (inLine - 1) / 2) * row.spacing,
        row.y,
        row.z - line * row.depth,
      );
    }

    function layout(level) {
      clearBoard();
      const [cols, rows] = gridForLevel(level);
      const board = buildBoard(level, SPECIES, ctx.rng);

      const spanX = cols * CARD_W + (cols - 1) * GAP;
      const spanY = rows * CARD_H + (rows - 1) * GAP;

      board.cards.forEach((entry, i) => {
        const col = i % cols;
        const rowIndex = Math.floor(i / cols);
        const x = -spanX / 2 + CARD_W / 2 + col * (CARD_W + GAP);
        const y = -spanY / 2 + CARD_H / 2 + rowIndex * (CARD_H + GAP);
        const card = makeCard(entry, x, y);
        ctx.world.add(card);
        cards.push(card);
      });

      // The collected row: a numeral-free progress bar a pre-reader can read at
      // a glance. It sits beyond the board's far edge with a full card of
      // clearance, and wraps onto further lines rather than growing sideways
      // until it leaves the screen.
      const ideal = CARD_W * COLLECTED_SCALE + 0.2;
      const perRow = Math.max(2, Math.round(spanX / ideal) + 1);
      row = {
        z: -spanY / 2 - CARD_H * 0.85,
        y: 0.45,
        spacing: Math.min(ideal, spanX / Math.max(1, perRow - 1)),
        perRow,
        depth: CARD_H * COLLECTED_SCALE + 0.2,
        total: cols * rows,
      };

      // Scale the whole board to fit whatever the screen actually is.
      const fit = Math.min(1.35, 13 / spanX, 8.5 / spanY);
      ctx.world.scale.setScalar(fit);
      // The room around it does not resize with the board.
      propRing.scale.setScalar(1 / fit);

      mismatchStreak = 0;
      celebrating = false;
      lastTouchAt = ctx.clock.time;
      nextHintAt = 0;
    }

    /**
     * Drive a card between face-down and face-up.
     *
     * The rotation stays on the inner flipper group; the wind-up lift and lean
     * stay on the outer card group, which is what keeps "flip" meaning a spin
     * about the card's own axis however the card is tilted.
     */
    function startFlip(card, to) {
      const d = card.userData;
      d.flipTween?.cancel();
      const from = d.flip;

      d.flipTween = ctx.tween.to({
        from: 0,
        to: 1,
        ms: FLIP_MS,
        ease: 'linear',
        onUpdate: (u) => {
          if (u < ANTICIPATION) {
            // Wind-up: the card lifts and leans back before anything turns.
            const k = u / ANTICIPATION;
            d.antic = k * k * (3 - 2 * k);
            d.flip = from;
          } else {
            const k = (u - ANTICIPATION) / (1 - ANTICIPATION);
            // Hand the wind-up's lift over to the flip's own arc, so the card
            // never drops back down between the two.
            d.antic = Math.max(0, 1 - k * 2.4);
            d.flip = from + (to - from) * (1 - (1 - k) ** 3);
          }
        },
        onDone: () => {
          d.antic = 0;
          d.flip = to;
          d.flipTween = null;
        },
      });
    }

    /** The standard "you touched it" response, restarted cleanly on a retap. */
    function popCard(card) {
      const d = card.userData;
      if (d.pop) d.pop.cancelled = true;
      d.pop = pop(ctx, card, { amount: 0.32, ms: 240 });
    }

    function reveal(card) {
      card.userData.faceUp = true;
      popCard(card);
      startFlip(card, 1);
      ctx.audio.play('poof');
    }

    function hide(card) {
      card.userData.faceUp = false;
      startFlip(card, 0);
    }

    /** Send a matched card up to its slot in the collected row. */
    function flyToRow(card, index) {
      const d = card.userData;
      d.flying = true;
      // Freeze it face-up: the animal has to stay visible all the way into the
      // row, which is the only reason the row means anything.
      d.flipTween?.cancel();
      d.flipTween = null;
      d.flip = 1;
      d.antic = 0;
      d.wiggle = 0;
      card.rotation.x = TILT;

      const target = rowSlot(index);
      collectTo(ctx, card, target, {
        ms: FLIGHT_MS,
        onDone: () => {
          card.position.copy(target);
          // collectTo spins the card as it travels and leaves that spin wherever
          // the last frame happened to put it — a card left 50 degrees round is
          // edge-on and unreadable. Turn to the nearest whole revolution, which
          // is never more than half a turn and reads as the spin settling.
          const spun = card.rotation.y;
          const square = Math.round(spun / (Math.PI * 2)) * Math.PI * 2;
          // collectTo also hands the card back at the size it started, and the
          // row wants them small. Pick up near where the flight's shrink left
          // off so the change of hands is invisible.
          card.scale.setScalar(COLLECTED_SCALE * 0.6);

          ctx.tween.to({
            from: 0,
            to: 1,
            ms: 320,
            ease: 'outCubic',
            onUpdate: (k) => {
              card.rotation.y = spun + (square - spun) * k;
              // A swell on the way in, so the row GAINS a card rather than a
              // card simply being there.
              card.scale.setScalar(
                COLLECTED_SCALE * (0.6 + 0.4 * k + Math.sin(k * Math.PI) * 0.12),
              );
            },
            onDone: () => {
              card.rotation.y = square;
              card.scale.setScalar(COLLECTED_SCALE);
            },
          });
        },
      });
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
        const i = cards.indexOf(card);
        if (i >= 0) cards.splice(i, 1);
        collected.push(card);

        const index = collected.length - 1;
        const id = ctx.timers.after(HOLD_MS, () => {
          pendingFlights.delete(id);
          flyToRow(card, index);
        });
        pendingFlights.add(id);
      }
      ctx.cam.shake(0.14, 120, performance.now());

      ctx.diff.success();

      if (cards.length === 0 && !celebrating) {
        celebrating = true;
        ctx.audio.play('cheer');
        celebrate(ctx, new THREE.Vector3(0, 2.2, 0), { colors: ctx.toy, scale: 1.2, shake: 0.24 });
        // Round boundary: the only safe moment to change level.
        ctx.timers.after(ROUND_MS, () => {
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
      for (const card of pair) {
        // Reset first: nudgeShake captures whatever rotation it finds as the
        // pose to return to, and two overlapping shakes would otherwise leave
        // a card permanently askew.
        card.rotation.z = 0;
        nudgeShake(ctx, card, { amount: 0.1, ms: 460 });
      }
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

    /** A touch that found no card still has to produce something. */
    function acknowledgeMiss(e) {
      const point = ctx.picking.planeY(e.x, e.y, 0.4);
      if (!point) return;
      ctx.audio.play('poof');
      missPuff(ctx, point);
    }

    ctx.input.onTap((e) => {
      lastTouchAt = ctx.clock.time;

      if (celebrating) {
        // The board is mid-celebration and there is nothing to flip, but a
        // touch is never swallowed.
        acknowledgeMiss(e);
        return;
      }

      const hit = ctx.picking.pick(e.x, e.y, cards, 70);

      if (turn.comparing) {
        // A third tap dismisses the mismatch immediately rather than being
        // queued — a queued tap firing after the reset reads to a child as the
        // board moving by itself.
        if (hideTimer) ctx.timers.cancel(hideTimer);
        hideTimer = null;
        for (const c of turn.resolve()) hide(c);
        if (hit) popCard(hit);
        else acknowledgeMiss(e);
        return;
      }

      if (!hit) {
        acknowledgeMiss(e);
        return;
      }
      if (hit.userData.faceUp) {
        // Acknowledge, so no touch is ever silently ignored.
        popCard(hit);
        return;
      }
      turn.flip(hit);
    });

    /**
     * One card at a time, and only while the board is idle. Its own rotation,
     * so it cannot collide with the mismatch shake on the outer group.
     */
    function offerHint(now) {
      if (celebrating || turn.comparing) return;
      if (now - lastTouchAt < IDLE_HINT_S || now < nextHintAt) return;
      nextHintAt = now + HINT_GAP_S;

      const sleeping = cards.filter((c) => !c.userData.faceUp && !c.userData.flipTween);
      if (sleeping.length) ctx.rng.pick(sleeping).userData.wiggle = 1;
    }

    function tickCard(card, dt, t) {
      const d = card.userData;
      d.flipper.rotation.y = d.flip * Math.PI;

      // A very slight breath. Enough that the board is never completely still,
      // far too little to be mistaken for something happening.
      const breathe = 1 + Math.sin(t * 1.3 + d.phase) * 0.014;
      d.flipper.scale.set(breathe, breathe, 1);

      let wave = 0;
      if (d.wiggle > 0) {
        d.wiggle = Math.max(0, d.wiggle - dt * 1.25);
        wave = d.wiggle * d.wiggle;
        d.flipper.rotation.z = Math.sin(t * 15) * 0.11 * wave;
      } else if (d.flipper.rotation.z !== 0) {
        d.flipper.rotation.z = 0;
      }

      // Once a card is flying, collectTo owns its position, rotation and scale.
      if (!d.flying) {
        card.position.y =
          d.home.y +
          // A lift toward the camera while flipping, so it reads as picked up
          // rather than spun in place.
          Math.sin(d.flip * Math.PI) * 0.55 +
          d.antic * 0.24 +
          wave * 0.14;
        card.rotation.x = TILT - d.antic * 0.18;
      }

      d.animal.userData.tick?.(dt, t + d.entry.slot);
    }

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);
        offerHint(t);

        for (const card of cards) tickCard(card, dt, t);
        for (const card of collected) tickCard(card, dt, t);
      },
    };
  },
};
