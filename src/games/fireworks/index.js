// Fireworks.
//
// A toy, not a game. `difficulty: null` — there is nothing to get better at,
// nothing to fail, and no reason to make it harder. Tap the sky and something
// beautiful happens; that is the whole product.
//
// TWILIGHT, not night. Deep blue with a lit horizon, never approaching black.
// A dark screen is genuinely frightening to some two-year-olds, and on a
// tablet held close it also makes the reflection of their own face the
// brightest thing they can see.

import * as THREE from 'three';
import { applyNightRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { dome } from '../../art/shapes.js';
import {
  PATTERNS,
  pickPattern,
  createEngagement,
  createIdleRescue,
  chargeScale,
  chargeAmount,
  STREAM_INTERVAL_S,
  MAX_SHELLS,
} from './logic.js';

export const MARKER = 'game-chunk-fireworks';

const PLANE_Z = 0;
const BURST_COLORS = [0xff5fa2, 0xffd400, 0x18c6c6, 0xffffff, 0xff8c1a, 0x7a5bff];

export default {
  id: 'fireworks',
  camera: 'sky',
  night: true,
  difficulty: null,

  create(ctx) {
    applyNightRig(ctx.scene);
    const camera = createCamera('sky', ctx.layout);

    // --- the sky ----------------------------------------------------------
    // A vertical gradient painted into a canvas texture: deep violet above,
    // warm lit horizon below. Cheap, and it is the single thing that keeps
    // this from reading as "the lights went out".
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 4;
    skyCanvas.height = 256;
    const g2d = skyCanvas.getContext('2d');
    const grad = g2d.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#241d46'); // deep violet overhead
    grad.addColorStop(0.55, '#3b3170');
    grad.addColorStop(0.86, '#7a5f92');
    grad.addColorStop(1, '#e0956b'); // warm lit horizon — never black
    g2d.fillStyle = grad;
    g2d.fillRect(0, 0, 4, 256);

    const skyTex = ctx.res.tex(new THREE.CanvasTexture(skyCanvas));
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(140, 90)),
      ctx.res.mat(new THREE.MeshBasicMaterial({ map: skyTex })),
    );
    sky.position.set(0, 10, -30);
    ctx.world.add(sky);

    // Moon
    const moon = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(1.5, ctx.quality.seg(24))),
      ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0xfff3dc })),
    );
    moon.position.set(-9, 17, -26);
    ctx.world.add(moon);

    // A silhouette skyline anchors the horizon and gives the bursts something
    // to be above.
    const silhouetteMat = ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0x1b1436 }));
    const skyline = new THREE.Group();
    const boxGeo = ctx.res.geo(new THREE.BoxGeometry(1, 1, 1));
    const domeGeo = ctx.res.geo(dome(1, 1, ctx.quality.seg(12)));
    for (let i = 0; i < 14; i++) {
      const isRound = ctx.rng.chance(0.25);
      const b = new THREE.Mesh(isRound ? domeGeo : boxGeo, silhouetteMat);
      const w = ctx.rng.range(2.2, 4.4);
      const h = ctx.rng.range(2.5, 7);
      b.scale.set(w, h, 1);
      b.position.set(-26 + i * 4 + ctx.rng.range(-1, 1), h / 2 - 3.2, -20);
      skyline.add(b);
    }
    ctx.world.add(skyline);

    // Star field, as additive spark instances would be wasteful — a few dozen
    // tiny unlit circles is enough and costs one draw call via a shared geo.
    if (ctx.quality.decor) {
      const starGeo = ctx.res.geo(new THREE.CircleGeometry(0.06, 6));
      const starMat = ctx.res.mat(
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }),
      );
      for (let i = 0; i < 46; i++) {
        const s = new THREE.Mesh(starGeo, starMat);
        s.position.set(ctx.rng.range(-30, 30), ctx.rng.range(6, 28), -25);
        s.scale.setScalar(ctx.rng.range(0.6, 1.5));
        ctx.world.add(s);
      }
    }

    // --- shells -----------------------------------------------------------
    const engagement = createEngagement();
    const idle = createIdleRescue();
    const shells = [];

    const rocketGeo = ctx.res.geo(new THREE.SphereGeometry(0.14, 8, 6));
    const rocketMat = ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0xfff3dc }));

    let view = ctx.layout.worldRectAt(camera, camera.position.z - PLANE_Z);

    function burst(position, scale) {
      const level = engagement.value;
      const pattern = pickPattern(level, ctx.rng);
      const budget = Math.floor(
        Math.min(ctx.quality.particleBudget, 220 + 520 * level) * scale,
      );
      const velocities = PATTERNS[pattern](budget, ctx.rng);
      const color = ctx.rng.pick(BURST_COLORS);
      const speed = (5.5 + 3.5 * level) * scale;

      for (const v of velocities) {
        ctx.particles.sparks({
          position,
          count: 1,
          color: ctx.rng.chance(0.22) ? 0xffffff : color,
          speed: speed * (0.85 + ctx.rng() * 0.3),
          size: 0.13 * scale,
          life: (pattern === 'willow' ? 1.5 : 1.05) * (0.8 + ctx.rng() * 0.4),
          gravity: pattern === 'willow' ? 0.55 : 0.28,
          spread: 0,
          direction: v,
        });
      }

      // Loudness follows engagement, never the first touch.
      ctx.audio.play('burst', { size: Math.min(1, level * 0.8 + (scale - 1) * 0.6) });
      if (level > 0.45) ctx.audio.play('crackle');
      if (level > 0.3) ctx.cam.shake(0.1 * level * scale, 140, performance.now());
    }

    function launch(target, scale = 1) {
      if (shells.length >= MAX_SHELLS) return;
      const rocket = new THREE.Mesh(rocketGeo, rocketMat);
      rocket.position.set(target.x * 0.55, -view.h * 0.55, PLANE_Z);
      ctx.world.add(rocket);
      shells.push({
        mesh: rocket,
        from: rocket.position.clone(),
        to: target.clone(),
        t: 0,
        dur: 0.55 + ctx.rng() * 0.15,
        scale,
      });
      ctx.audio.play('launch');
    }

    function skyPoint(x, y) {
      return ctx.picking.planeZ(x, y, camera.position.z - PLANE_Z);
    }

    // --- input ------------------------------------------------------------
    // Up to three concurrent touches, each tracked independently so two
    // children can play at once without fighting over one rocket.
    const held = new Map();

    ctx.input.onPress((e) => {
      engagement.touch();
      idle.touch();
      const point = skyPoint(e.x, e.y);
      if (!point) return;
      held.set(e.id, { at: ctx.clock.time, point, lastStream: ctx.clock.time });
    });

    ctx.input.onMove((e) => {
      const h = held.get(e.id);
      if (!h) return;
      const point = skyPoint(e.x, e.y);
      if (!point) return;
      h.point = point;
      // Dragging paints a stream of shells.
      if (ctx.clock.time - h.lastStream >= STREAM_INTERVAL_S) {
        h.lastStream = ctx.clock.time;
        h.streamed = true;
        idle.touch();
        launch(point, 1);
      }
    });

    function release(e) {
      const h = held.get(e.id);
      held.delete(e.id);
      if (!h) return;
      // A hold that never streamed launches one charged shell. Charging is
      // discoverable purely by accident, which is the only way a pre-reader
      // will ever find it.
      if (!h.streamed) launch(h.point, chargeScale(ctx.clock.time - h.at));
    }

    ctx.input.onTap(release);
    ctx.input.onDragEnd(release);
    ctx.input.onCancel((e) => held.delete(e.id));

    return {
      camera,

      resize() {
        view = ctx.layout.worldRectAt(camera, camera.position.z - PLANE_Z);
      },

      update(dt, t) {
        engagement.tick(dt);

        // While a finger is down and still, show the charge building.
        for (const h of held.values()) {
          h.charge = chargeAmount(ctx.clock.time - h.at);
        }

        if (idle.step(dt, ctx.rng)) {
          launch(
            new THREE.Vector3(
              ctx.rng.range(-view.w * 0.32, view.w * 0.32),
              ctx.rng.range(view.h * 0.05, view.h * 0.32),
              PLANE_Z,
            ),
            1,
          );
        }

        for (let i = shells.length - 1; i >= 0; i--) {
          const s = shells[i];
          s.t += dt / s.dur;
          if (s.t >= 1) {
            burst(s.to, s.scale);
            ctx.world.remove(s.mesh);
            shells.splice(i, 1);
            continue;
          }
          // Ease out on the way up, so it decelerates into the burst.
          const p = 1 - (1 - s.t) ** 2;
          s.mesh.position.lerpVectors(s.from, s.to, p);
          // A short trail behind the rocket.
          if (ctx.quality.decor && ctx.rng.chance(0.7)) {
            ctx.particles.sparks({
              position: s.mesh.position.clone(),
              count: 1,
              color: 0xffd400,
              speed: 0.6,
              size: 0.07,
              life: 0.3,
              gravity: 0.1,
            });
          }
        }

        moon.position.x = -9 + Math.sin(t * 0.04) * 0.6;
      },
    };
  },
};
