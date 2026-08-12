// Color Mixer.
//
// A chunky creature stands on a pedestal at an art table: paint pots on a
// palette board in front, a splattered easel behind, a water bucket off to the
// side. Tap a pot to throw paint at the creature. At level 0 there is no target
// at all — just painting. From level 1 a small painted copy of the creature
// appears on a stand beside it, and matching its colour triggers the
// celebration.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { buildEnvironment } from '../../art/environment.js';
import { roundedBox, eyes, dome } from '../../art/shapes.js';
import { pop, hop, celebrate, missPuff } from '../../engine/juice.js';
import {
  knobsFor,
  isFreePaintLevel,
  splat,
  rybToRgb,
  distance,
  generateTarget,
  isMatch,
  START_MIX,
  POT_NAMES,
  SPLATS_TO_DANCE,
} from './logic.js';

export const MARKER = 'game-chunk-color-mixer';

const POT_COLORS = {
  red: 0xff4d4d,
  yellow: 0xffd400,
  blue: 0x3b8cff,
  white: 0xffffff,
};

/** Spacing of the pot row, and the widest row the palette board is built for. */
const POT_GAP = 1.7;
const BOARD_WIDTH = 7.5;

/**
 * How long paint takes to spread over the creature.
 *
 * An instant colour swap reads as a bug — the creature was one colour and now
 * it is another, with nothing in between. Over a third of a second the eye
 * follows the change and reads it as paint soaking in.
 */
const PAINT_MS = 350;

/** Travel time of the droplets, so the colour starts changing as they land. */
const PAINT_TRAVEL_MS = 90;

export default {
  id: 'color-mixer',
  camera: 'table',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.26 });
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 6.8, 12.4);
    camera.lookAt(0, 1.1, 0.6);

    const _env = buildEnvironment(ctx, 'playroom');

    let knobs = knobsFor(ctx.diff.level);
    let mix = START_MIX;
    let target = null;
    let splats = 0;
    let dancing = 0;

    // How pleased the creature is right now, 0..1. Decays every frame and
    // drives the mouth and the arm swing, so a burst of taps visibly builds up
    // rather than each tap resetting the same one-shot animation.
    let joy = 0;
    // Where the pupils are pointing, -1 left to +1 right.
    let lookAt = 0;
    let lookWant = 0;
    let blink = 0;
    let nextBlink = ctx.rng.range(1.8, 4.2);
    // One hop at a time — see reactToPaint.
    let hopping = false;
    let hatPop = null;

    // Shared wood and paper, so the easel, the palette board and the target
    // stand all read as parts of the same art table.
    const woodMat = ctx.shared.toyMaterial({ color: ctx.palette.brown });
    const paperMat = ctx.shared.toyMaterial({ color: ctx.palette.cream });
    const inkMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0x2e3440 }));

    // --- the creature -----------------------------------------------------
    //
    // Two nested groups on purpose. The rig carries the idle bob and the dance,
    // which update() rewrites every frame; the body carries hop() and pop(),
    // which own position.y and scale for the whole length of a tween. Driving
    // both from one object would make the frame loop fight the tween and the
    // hop would never leave the ground.
    const creatureRig = new THREE.Group();
    creatureRig.position.set(0, 1.5, 0);
    const creature = new THREE.Group();
    creatureRig.add(creature);

    // Its material is per-instance, not shared: this is the one object in the
    // arcade whose colour changes at runtime.
    const skin = ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0xffffff }));

    const bodyMesh = new THREE.Mesh(
      ctx.res.geo(new THREE.SphereGeometry(1.25, ctx.quality.seg(20), ctx.quality.seg(16))),
      skin,
    );
    bodyMesh.scale.set(1, 1.1, 1);
    bodyMesh.castShadow = true;
    creature.add(bodyMesh);

    const hat = new THREE.Mesh(ctx.res.geo(dome(0.7, 0.6, ctx.quality.seg(14))), skin);
    hat.position.y = 1.2;
    creature.add(hat);

    const armGeo = ctx.res.geo(new THREE.CapsuleGeometry(0.22, 0.5, 3, 10));
    const arms = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeo, skin);
      arm.position.set(side * 1.3, -0.1, 0.2);
      arm.rotation.z = side * 0.6;
      creature.add(arm);
      // Opposed phases, so the arms swing like arms rather than like a gate.
      arms.push({ mesh: arm, side, phase: side > 0 ? Math.PI : 0 });
    }

    const face = eyes({ radius: 0.26, spacing: 0.46, pupil: 0.13 });
    face.position.set(0, 0.35, 1.12);
    face.userData.geometries.forEach((g) => ctx.res.geo(g));
    face.userData.materials.forEach((m) => ctx.res.mat(m));
    creature.add(face);

    // Both mouths sit proud of the body. The body is an ellipsoid 1.25 across
    // and 1.375 tall, so its surface below the eyeline is already past z = 1.24
    // — anything nearer than that is swallowed by its own face.
    const mouthSmile = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(0.22, 0.06, 8, 14, Math.PI)),
      inkMat,
    );
    mouthSmile.position.set(0, -0.16, 1.26);
    mouthSmile.rotation.z = Math.PI;
    creature.add(mouthSmile);

    // A second, open mouth swapped in while it dances. Stretching the smile
    // into an O would need a morph; two meshes and a visible flag cannot fail.
    const mouthOpen = new THREE.Mesh(
      ctx.res.geo(new THREE.SphereGeometry(0.24, ctx.quality.seg(12), ctx.quality.seg(10))),
      inkMat,
    );
    mouthOpen.position.set(0, -0.2, 1.2);
    mouthOpen.visible = false;
    creature.add(mouthOpen);

    ctx.world.add(creatureRig);

    const pedestal = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(1.5, 1.8, 0.6, ctx.quality.seg(18))),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.brown })),
    );
    pedestal.position.y = 0.3;
    pedestal.receiveShadow = true;
    ctx.world.add(pedestal);

    // --- the easel behind ---------------------------------------------------
    //
    // Pure set dressing, so it goes away on the LOW tier. Its job is to say
    // "this is a painting table" before anything is touched, and to give the
    // creature a background to be a silhouette against instead of open sky.
    if (ctx.quality.decor) {
      const easel = new THREE.Group();
      easel.position.set(0, 0, -4.2);

      const legGeo = ctx.res.geo(new THREE.CylinderGeometry(0.15, 0.17, 5, ctx.quality.seg(10)));
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, woodMat);
        leg.position.set(side * 2.1, 2.4, 0.05);
        leg.rotation.z = -side * 0.12;
        easel.add(leg);
      }

      const ledge = new THREE.Mesh(ctx.res.geo(roundedBox(4.9, 0.32, 0.55, 0.12)), woodMat);
      ledge.position.set(0, 1.35, 0.34);
      easel.add(ledge);

      const canvas = new THREE.Mesh(ctx.res.geo(roundedBox(4.5, 3.4, 0.3, 0.16)), paperMat);
      canvas.position.set(0, 3.1, 0.18);
      easel.add(canvas);

      // Splats already on the canvas: evidence that painting happens here.
      const blobGeo = ctx.res.geo(
        new THREE.SphereGeometry(0.3, ctx.quality.seg(10), ctx.quality.seg(8)),
      );
      for (let i = 0; i < 9; i++) {
        const blob = new THREE.Mesh(blobGeo, ctx.shared.toyMaterial({ color: ctx.rng.pick(ctx.toy) }));
        blob.position.set(
          ctx.rng.range(-1.7, 1.7),
          3.1 + ctx.rng.range(-1.2, 1.2),
          0.34,
        );
        // Flattened front to back so they read as paint ON the canvas rather
        // than as balls stuck to it.
        blob.scale.set(ctx.rng.range(0.7, 1.5), ctx.rng.range(0.6, 1.2), 0.26);
        easel.add(blob);
      }

      ctx.world.add(easel);
    }

    // --- the palette board under the pots -----------------------------------
    //
    // Built at the four-pot width and scaled to whatever the level offers, so
    // changing levels never rebuilds a geometry.
    const paletteBoard = new THREE.Mesh(
      ctx.res.geo(roundedBox(BOARD_WIDTH, 2.7, 0.2, 0.5)),
      woodMat,
    );
    paletteBoard.rotation.x = -Math.PI / 2;
    paletteBoard.position.set(0, 0.07, 4.2);
    paletteBoard.receiveShadow = true;
    ctx.world.add(paletteBoard);

    if (ctx.quality.decor) {
      // Dabs of dried paint along the near edge of the board. Placed inside the
      // three-pot width so they stay on the board at every level.
      const dabGeo = ctx.res.geo(new THREE.CylinderGeometry(0.26, 0.26, 0.07, ctx.quality.seg(12)));
      [-2.2, -1.1, 0, 1.1, 2.2].forEach((x, i) => {
        const dab = new THREE.Mesh(
          dabGeo,
          ctx.shared.toyMaterial({ color: ctx.toy[(i * 2) % ctx.toy.length] }),
        );
        dab.position.set(x, 0.18, 5.15);
        dab.scale.set(1, 1, ctx.rng.range(0.8, 1.25));
        ctx.world.add(dab);
      });
    }

    // --- pots -------------------------------------------------------------
    const potGeo = ctx.res.geo(new THREE.CylinderGeometry(0.62, 0.5, 0.7, ctx.quality.seg(16)));
    const pots = [];

    function buildPots() {
      for (const p of pots) ctx.world.remove(p);
      pots.length = 0;
      const names = POT_NAMES.slice(0, knobs.potCount);
      const span = (names.length - 1) * POT_GAP;
      names.forEach((name, i) => {
        const pot = new THREE.Mesh(
          potGeo,
          ctx.shared.toyMaterial({ color: POT_COLORS[name], shiny: true }),
        );
        pot.position.set(-span / 2 + i * POT_GAP, 0.4, 4.2);
        pot.castShadow = true;
        pot.userData = { pot: name, bounce: 0 };
        ctx.world.add(pot);
        pots.push(pot);
      });
      // Keep a hand's width of board showing either side of the row. The margin
      // is what keeps the board clear of the bucket at the four-pot width.
      paletteBoard.scale.x = (span + 2) / BOARD_WIDTH;
    }

    // --- the water bucket ---------------------------------------------------
    //
    // The undo. A child who has mashed every pot ends up somewhere they did not
    // mean to go, and without a way back the only escape is leaving the game.
    // Deliberately not shaped or coloured like a pot: a pail with a handle and
    // a bright disc of water in it, standing on its own away from the row.
    // Set back from the pot row rather than beside it: at this camera the far
    // side of the table is wider on screen than the near side, so a prop out to
    // the right has to sit deeper or it walks off the edge of an iPad.
    const bucket = new THREE.Group();
    bucket.position.set(4.3, 0.05, 2.2);

    const pail = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(0.8, 0.62, 1, ctx.quality.seg(16))),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0xbcd3e0 })),
    );
    pail.position.y = 0.5;
    pail.castShadow = true;
    bucket.add(pail);

    const pailRim = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(0.8, 0.09, 8, ctx.quality.seg(18))),
      ctx.shared.toyMaterial({ color: ctx.palette.teal, shiny: true }),
    );
    pailRim.position.y = 1;
    pailRim.rotation.x = -Math.PI / 2;
    bucket.add(pailRim);

    const water = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(0.74, ctx.quality.seg(20))),
      ctx.res.mat(new THREE.MeshPhongMaterial({ color: 0x7fd4f2, shininess: 70, specular: 0x333333 })),
    );
    water.position.y = 0.94;
    water.rotation.x = -Math.PI / 2;
    bucket.add(water);

    // Bubbles turning slowly on the surface. Movement is what makes a flat disc
    // read as water rather than as a blue lid.
    const bubbles = new THREE.Group();
    bubbles.position.y = 0.97;
    const bubbleGeo = ctx.res.geo(
      new THREE.SphereGeometry(0.11, ctx.quality.seg(8), ctx.quality.seg(6)),
    );
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(bubbleGeo, paperMat);
      const a = (i / 3) * Math.PI * 2;
      b.position.set(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36);
      b.scale.y = 0.5;
      bubbles.add(b);
    }
    bucket.add(bubbles);

    const handle = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(0.78, 0.07, 6, ctx.quality.seg(14), Math.PI)),
      ctx.shared.toyMaterial({ color: ctx.palette.teal, shiny: true }),
    );
    handle.position.y = 0.98;
    bucket.add(handle);

    ctx.world.add(bucket);

    // --- the target stand (absent at level 0) -------------------------------
    //
    // A small copy of the creature, painted the target colour, standing in a
    // frame beside the real one. A bare colour card asks the child to hold an
    // abstraction; a little painted twin says "make it look like this" in the
    // only language they have here, which is looking.
    const targetMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const targetStand = new THREE.Group();
    targetStand.position.set(-4.1, 0, 1.5);
    targetStand.visible = false;

    const standBase = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(0.8, 0.95, 0.3, ctx.quality.seg(16))),
      woodMat,
    );
    standBase.position.y = 0.15;
    standBase.receiveShadow = true;
    targetStand.add(standBase);

    const post = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(0.17, 0.21, 2.1, ctx.quality.seg(10))),
      woodMat,
    );
    post.position.y = 1.25;
    targetStand.add(post);

    const frame = new THREE.Mesh(ctx.res.geo(roundedBox(2, 2, 0.3, 0.22)), paperMat);
    frame.position.y = 2.5;
    targetStand.add(frame);

    const mini = new THREE.Group();
    mini.position.set(0, 2.42, 0.34);
    const miniBody = new THREE.Mesh(
      ctx.res.geo(new THREE.SphereGeometry(0.56, ctx.quality.seg(14), ctx.quality.seg(10))),
      targetMat,
    );
    miniBody.scale.set(1, 1.1, 1);
    mini.add(miniBody);
    const miniHat = new THREE.Mesh(ctx.res.geo(dome(0.32, 0.28, ctx.quality.seg(12))), targetMat);
    miniHat.position.y = 0.54;
    mini.add(miniHat);
    targetStand.add(mini);

    ctx.world.add(targetStand);

    // --- colour -------------------------------------------------------------
    let paintTween = null;

    function mixHex(m) {
      const [r, g, b] = rybToRgb(m);
      return new THREE.Color(r, g, b).getHex();
    }

    /** Snap the creature to a mix. Used when a round starts, never mid-play. */
    function setSkinNow(m) {
      paintTween?.cancel();
      paintTween = null;
      const [r, g, b] = rybToRgb(m);
      skin.color.setRGB(r, g, b);
    }

    /**
     * Soak a new mix in over `ms`. The previous transition is cancelled rather
     * than layered, so mashing four pots in a second ends on the right colour
     * instead of on whichever tween finished last.
     */
    function soakSkinTo(m, ms = PAINT_MS) {
      paintTween?.cancel();
      const from = skin.color.clone();
      const [r, g, b] = rybToRgb(m);
      const to = new THREE.Color().setRGB(r, g, b);
      paintTween = ctx.tween.to({
        from: 0,
        to: 1,
        ms,
        delay: PAINT_TRAVEL_MS,
        ease: 'outCubic',
        onUpdate: (k) => {
          skin.color.copy(from).lerp(to, k);
        },
        onDone: () => {
          paintTween = null;
        },
      });
    }

    function newRound() {
      knobs = knobsFor(ctx.diff.level);
      buildPots();
      mix = START_MIX;
      splats = 0;
      dancing = 0;
      joy = 0;
      setSkinNow(mix);

      if (isFreePaintLevel(ctx.diff.level)) {
        target = null;
        targetStand.visible = false;
      } else {
        const generated = generateTarget(ctx.diff.level, ctx.rng, POT_NAMES);
        target = generated.mix;
        const [r, g, b] = rybToRgb(target);
        targetMat.color.setRGB(r, g, b);
        targetStand.visible = true;
      }
      mini.scale.setScalar(1);
    }

    /**
     * The creature's answer to being painted: a hop, plus a bounce of the hat.
     *
     * The hat is what makes a second splat during a hop still feel answered.
     * Re-hopping mid-flight would capture an airborne resting height and leave
     * the creature drifting up the screen, so the hop waits its turn while the
     * hat — which nothing else animates — reacts every single time.
     */
    function reactToPaint() {
      joy = 1;
      if (hatPop) hatPop.cancelled = true;
      hatPop = pop(ctx, hat, { amount: 0.34, ms: 240 });
      if (hopping) return;
      hopping = true;
      hop(ctx, creature, {
        height: 0.42,
        ms: 470,
        onLand: () => {
          hopping = false;
        },
      });
    }

    /**
     * Droplets thrown from a source toward the creature, then a small splash
     * where they land. The travel is what makes it read as being painted rather
     * than as changing colour by itself.
     */
    function throwPaint(fromPos, colors) {
      const landing = creatureRig.position.clone().add(new THREE.Vector3(0, 0.1, 0.95));
      const dir = landing.clone().sub(fromPos).normalize();

      ctx.particles.burst({
        position: fromPos,
        count: 14,
        color: colors,
        speed: 7.5,
        spread: 0.3,
        size: 0.16,
        life: 0.42,
        gravity: 0.25,
        direction: dir,
      });

      ctx.timers.after(PAINT_TRAVEL_MS + 30, () => {
        ctx.particles.sparks({
          position: landing,
          count: 10,
          color: colors,
          speed: 2.6,
          size: 0.12,
          life: 0.4,
          gravity: 0.5,
        });
      });
    }

    function winRound() {
      // Lock input on the same frame as the match, but hold the confetti back
      // until the paint has actually finished soaking in — the child needs to
      // SEE the creature become the colour before being told they did it.
      dancing = 1;
      joy = 1;
      ctx.audio.play('success', { step: 5 });
      ctx.diff.success();

      ctx.timers.after(PAINT_TRAVEL_MS + PAINT_MS, () => {
        ctx.audio.play('cheer');
        celebrate(ctx, creatureRig.position.clone().add(new THREE.Vector3(0, 0.6, 0)), {
          colors: [...ctx.toy, mixHex(mix)],
          scale: 1.1,
          shake: 0.2,
        });
      });

      ctx.timers.after(1600, () => {
        ctx.diff.commit();
        newRound();
      });
    }

    function paintFrom(pot) {
      pot.userData.bounce = 1;
      pop(ctx, pot, { amount: 0.34, ms: 260 });

      mix = splat(mix, pot.userData.pot);
      splats++;
      soakSkinTo(mix);
      reactToPaint();
      // Glance at whichever pot just got thrown, so the creature is looking at
      // what is happening to it.
      lookWant = Math.max(-1, Math.min(1, pot.position.x / 2.4));

      ctx.audio.play('poof');
      ctx.audio.play('chime', { step: Math.min(splats, 7) });

      throwPaint(pot.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.45, 0)), [
        POT_COLORS[pot.userData.pot],
        mixHex(mix),
      ]);

      if (target && isMatch(mix, target, knobs.tolerance)) {
        winRound();
      } else if (!target && splats >= SPLATS_TO_DANCE) {
        // Free painting has its own reward: after a few splats the creature
        // comes alive on its own. No goal, no failure, just a payoff for
        // playing.
        splats = 0;
        dancing = 1;
        ctx.audio.play('cheer');
        ctx.timers.after(1400, () => {
          dancing = 0;
        });
      }
    }

    function rinse() {
      pop(ctx, bucket, { amount: 0.3, ms: 300 });
      ctx.audio.play('whoosh');
      ctx.audio.play('sparkle', { step: 2 });

      mix = START_MIX;
      soakSkinTo(mix, 420);
      reactToPaint();
      lookWant = 1;

      // Water leaving the bucket, using the same throw as the paint so the
      // child reads it as "the bucket did that to the creature".
      const spout = bucket.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1, 0));
      throwPaint(spout, [0xffffff, 0xbfeaff]);
      ctx.particles.sparks({
        position: spout,
        count: 12,
        color: [0xffffff, 0xbfeaff],
        speed: 3.2,
        size: 0.13,
        life: 0.5,
        gravity: 0.8,
      });

      // Splats are deliberately NOT reset. Rinsing is playing, and taking away
      // progress toward the free-paint dance would teach a child that using the
      // bucket costs them something.
    }

    ctx.input.onTap((e) => {
      if (dancing > 0) {
        // Never a dead touch, even mid-celebration: the tap joins in.
        const at = ctx.picking.planeY(e.x, e.y, 1.4);
        if (at) {
          ctx.particles.sparks({
            position: at,
            count: 8,
            color: [ctx.palette.white, ctx.palette.yellow],
            speed: 2.4,
            size: 0.11,
            life: 0.45,
            gravity: 0.2,
          });
        }
        ctx.audio.play('sparkle', { step: 6 });
        return;
      }

      // Pots and the bucket compete on equal terms first, so a tap between them
      // goes to whichever is genuinely nearer.
      const hit = ctx.picking.pick(e.x, e.y, [...pots, bucket], 70);
      if (hit === bucket) {
        rinse();
        return;
      }
      if (hit) {
        paintFrom(hit);
        return;
      }

      // Tapping the creature makes it giggle.
      const hitCreature = ctx.picking.pick(e.x, e.y, [creatureRig], 90);
      if (hitCreature) {
        ctx.audio.play('boing');
        joy = 1;
        dancing = Math.max(dancing, 0.45);
        return;
      }

      // Tapping the target says "yes, that one" — additive attention on the
      // thing to copy, never a correction of what the child already did.
      if (targetStand.visible) {
        const hitTarget = ctx.picking.pick(e.x, e.y, [targetStand], 80);
        if (hitTarget) {
          pop(ctx, targetStand, { amount: 0.22, ms: 300 });
          ctx.audio.play('sparkle', { step: 4 });
          ctx.particles.sparks({
            position: mini.getWorldPosition(new THREE.Vector3()),
            count: 10,
            color: [ctx.palette.white, mixHex(target ?? START_MIX)],
            speed: 2.4,
            size: 0.11,
            life: 0.5,
            gravity: 0.1,
          });
          return;
        }
      }

      // The bucket gets one last, very generous pass. It is the way out of a
      // colour the child did not want, so it must be the easiest thing on the
      // table to hit — but only after everything else has had its chance.
      const lateBucket = ctx.picking.pick(e.x, e.y, [bucket], 120);
      if (lateBucket) {
        rinse();
        return;
      }

      ctx.audio.play('poof');
      const at = ctx.picking.planeY(e.x, e.y, 0.6);
      if (at) missPuff(ctx, at);
    });

    newRound();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);

        joy = Math.max(0, joy - dt * 1.6);
        lookWant *= Math.max(0, 1 - dt * 1.4);
        lookAt += (lookWant - lookAt) * Math.min(1, dt * 6);
        face.userData.look(lookAt);

        // Blinking. A creature whose eyes never close reads as a doll; this is
        // the cheapest possible signal that something is home.
        if (blink > 0) {
          blink = Math.max(0, blink - dt * 7);
          const shut = Math.sin((1 - blink) * Math.PI);
          for (const eye of face.children) eye.scale.y = 1 - shut * 0.86;
        } else {
          nextBlink -= dt;
          if (nextBlink <= 0) {
            blink = 1;
            nextBlink = ctx.rng.range(2.4, 5.6);
          }
          for (const eye of face.children) eye.scale.y = 1;
        }

        const bob = Math.sin(t * 2) * 0.06;
        if (dancing > 0) {
          dancing = Math.max(0, dancing - dt * 0.7);
          creatureRig.position.y = 1.5 + Math.abs(Math.sin(t * 9)) * 0.55;
          creatureRig.rotation.y = Math.sin(t * 7) * 0.35;
          creatureRig.rotation.z = Math.sin(t * 11) * 0.1;
        } else {
          creatureRig.position.y = 1.5 + bob;
          creatureRig.rotation.y += (0 - creatureRig.rotation.y) * Math.min(1, dt * 5);
          creatureRig.rotation.z += (0 - creatureRig.rotation.z) * Math.min(1, dt * 5);
        }

        // Singing while it dances, a widening grin the rest of the time.
        const singing = dancing > 0.15;
        mouthOpen.visible = singing;
        mouthSmile.visible = !singing;
        if (singing) {
          const o = 0.8 + Math.abs(Math.sin(t * 9)) * 0.7;
          mouthOpen.scale.set(o, o, 0.7);
        } else {
          mouthSmile.scale.set(1 + joy * 0.45, 1 + joy * 0.3, 1);
        }

        for (const a of arms) {
          const swing = Math.sin(t * (dancing > 0 ? 9 : 1.7) + a.phase) *
            (dancing > 0 ? 0.5 : 0.09 + joy * 0.22);
          a.mesh.rotation.z = a.side * (0.6 + (dancing > 0 ? 0.45 : 0) + joy * 0.2 + swing);
          a.mesh.rotation.x = swing * 0.5;
        }

        for (const pot of pots) {
          const d = pot.userData;
          if (d.bounce > 0) {
            d.bounce = Math.max(0, d.bounce - dt * 3);
            pot.position.y = 0.4 + Math.sin((1 - d.bounce) * Math.PI) * 0.3;
          } else {
            pot.position.y = 0.4;
          }
        }

        bubbles.rotation.y += dt * 0.6;

        if (targetStand.visible && target) {
          // The closer the mix gets, the more the twin breathes. Ramped off the
          // level's own tolerance, so it reaches full strength exactly where the
          // match is scored rather than at some constant distance that means
          // "warm" at one level and "practically there" at another.
          const tol = Math.max(0.01, knobs.tolerance);
          const near = Math.max(0, Math.min(1, (tol * 2.5 - distance(mix, target)) / (tol * 1.5)));
          mini.scale.setScalar(1 + near * (0.06 + Math.sin(t * 3.6) * 0.06));
          mini.rotation.y = Math.sin(t * 0.9) * 0.3;
        }
      },
    };
  },
};
