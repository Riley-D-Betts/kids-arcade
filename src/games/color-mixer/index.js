// Color Mixer.
//
// A chunky creature on a pedestal and a row of paint pots. Tap a pot to splash
// colour on it. At level 0 there is no target at all — just painting. From
// level 1 a target swatch appears, and matching it triggers the celebration.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox, eyes, dome } from '../../art/shapes.js';
import {
  knobsFor,
  isFreePaintLevel,
  splat,
  rybToRgb,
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

    const ground = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(40, 40)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.grass })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ctx.world.add(ground);

    let knobs = knobsFor(ctx.diff.level);
    let mix = START_MIX;
    let target = null;
    let splats = 0;
    let dancing = 0;

    // --- the creature -----------------------------------------------------
    const creature = new THREE.Group();
    creature.position.set(0, 1.5, 0);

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

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(
        ctx.res.geo(new THREE.CapsuleGeometry(0.22, 0.5, 3, 10)),
        skin,
      );
      arm.position.set(side * 1.3, -0.1, 0.2);
      arm.rotation.z = side * 0.6;
      creature.add(arm);
    }

    const face = eyes({ radius: 0.26, spacing: 0.46, pupil: 0.13 });
    face.position.set(0, 0.35, 1.12);
    face.userData.geometries.forEach((g) => ctx.res.geo(g));
    face.userData.materials.forEach((m) => ctx.res.mat(m));
    creature.add(face);

    const mouth = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(0.22, 0.06, 8, 14, Math.PI)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0x2e3440 })),
    );
    mouth.position.set(0, -0.16, 1.14);
    mouth.rotation.z = Math.PI;
    creature.add(mouth);
    ctx.world.add(creature);

    const pedestal = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(1.5, 1.8, 0.6, ctx.quality.seg(18))),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.brown })),
    );
    pedestal.position.y = 0.3;
    pedestal.receiveShadow = true;
    ctx.world.add(pedestal);

    // --- pots -------------------------------------------------------------
    const potGeo = ctx.res.geo(new THREE.CylinderGeometry(0.62, 0.5, 0.7, ctx.quality.seg(16)));
    const pots = [];

    function buildPots() {
      for (const p of pots) ctx.world.remove(p);
      pots.length = 0;
      const names = POT_NAMES.slice(0, knobs.potCount);
      const span = (names.length - 1) * 1.7;
      names.forEach((name, i) => {
        const pot = new THREE.Mesh(
          potGeo,
          ctx.shared.toyMaterial({ color: POT_COLORS[name], shiny: true }),
        );
        pot.position.set(-span / 2 + i * 1.7, 0.4, 4.2);
        pot.castShadow = true;
        pot.userData = { pot: name, bounce: 0 };
        ctx.world.add(pot);
        pots.push(pot);
      });
    }

    // --- the target swatch (absent at level 0) ----------------------------
    const swatch = new THREE.Mesh(
      ctx.res.geo(roundedBox(1.5, 1.5, 0.25, 0.2)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0xffffff })),
    );
    swatch.position.set(-4.6, 2.4, 1.2);
    swatch.visible = false;
    ctx.world.add(swatch);

    function applyMix() {
      const [r, g, b] = rybToRgb(mix);
      skin.color.setRGB(r, g, b);
    }

    function newRound() {
      knobs = knobsFor(ctx.diff.level);
      buildPots();
      mix = START_MIX;
      splats = 0;
      dancing = 0;
      applyMix();

      if (isFreePaintLevel(ctx.diff.level)) {
        target = null;
        swatch.visible = false;
      } else {
        const generated = generateTarget(ctx.diff.level, ctx.rng, POT_NAMES);
        target = generated.mix;
        const [r, g, b] = rybToRgb(target);
        swatch.material.color.setRGB(r, g, b);
        swatch.visible = true;
      }
    }

    function celebrate() {
      dancing = 1;
      ctx.audio.play('cheer');
      ctx.particles.burst({
        position: creature.position.clone(),
        count: 34,
        color: ctx.toy,
        speed: 5.5,
        size: 0.19,
      });
      ctx.cam.shake(0.2, 180, performance.now());
      ctx.diff.success();
      ctx.timers.after(1500, () => {
        ctx.diff.commit();
        newRound();
      });
    }

    ctx.input.onTap((e) => {
      if (dancing > 0) return;

      const pot = ctx.picking.pick(e.x, e.y, pots, 70);
      if (pot) {
        pot.userData.bounce = 1;
        mix = splat(mix, pot.userData.pot);
        applyMix();
        splats++;

        ctx.audio.play('poof');
        ctx.audio.play('chime', { step: Math.min(splats, 7) });
        const [r, g, b] = rybToRgb(mix);
        const hex = new THREE.Color(r, g, b).getHex();
        ctx.particles.burst({
          position: creature.position.clone().add(new THREE.Vector3(0, 0, 1)),
          count: 12,
          color: [hex, ctx.palette.white],
          speed: 3.2,
          size: 0.15,
          life: 0.6,
        });

        if (target && isMatch(mix, target, knobs.tolerance)) {
          celebrate();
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
        return;
      }

      // Tapping the creature makes it giggle.
      const hitCreature = ctx.picking.pick(e.x, e.y, [creature], 90);
      if (hitCreature) {
        ctx.audio.play('boing');
        dancing = Math.max(dancing, 0.45);
        return;
      }

      ctx.audio.play('poof');
    });

    newRound();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);

        const bob = Math.sin(t * 2) * 0.06;
        if (dancing > 0) {
          dancing = Math.max(0, dancing - dt * 0.7);
          creature.position.y = 1.5 + Math.abs(Math.sin(t * 9)) * 0.55;
          creature.rotation.y = Math.sin(t * 7) * 0.35;
          creature.rotation.z = Math.sin(t * 11) * 0.1;
        } else {
          creature.position.y = 1.5 + bob;
          creature.rotation.y += (0 - creature.rotation.y) * Math.min(1, dt * 5);
          creature.rotation.z += (0 - creature.rotation.z) * Math.min(1, dt * 5);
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

        if (swatch.visible) swatch.rotation.y = Math.sin(t * 0.9) * 0.3;
      },
    };
  },
};
