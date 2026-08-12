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
import { setSquash } from '../../engine/juice.js';
import {
  PATTERNS,
  SPEED_FROM_LENGTH,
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

// How each shell hangs in the air once it has opened. A willow has to outlive
// and outfall everything else or it does not droop; a comet's tail has to
// outlive its head or the streak collapses into a dash.
const SHELL_FEEL = {
  willow: { life: 1.5, gravity: 0.55 },
  comet: { life: 1.4, gravity: 0.34 },
  default: { life: 1.05, gravity: 0.28 },
};

// Scratch vectors. Hundreds of particles are emitted per burst and the pool
// copies their position and direction immediately, so allocating a Vector3 per
// particle would only be work for the garbage collector to undo mid-show.
const FLASH_DIR = new THREE.Vector3();
const TRAIL_POS = new THREE.Vector3();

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

    // A soft halo behind the moon.
    //
    // A flat disc of even opacity would read as a plate with a hard rim, so
    // this is a radial gradient painted into a canvas and blended ADDITIVELY:
    // black adds nothing, which means the edge fades to exactly the sky with
    // no transparency sorting to get wrong.
    let halo = null;
    if (ctx.quality.decor) {
      const haloCanvas = document.createElement('canvas');
      haloCanvas.width = 64;
      haloCanvas.height = 64;
      const h2d = haloCanvas.getContext('2d');
      const haloGrad = h2d.createRadialGradient(32, 32, 0, 32, 32, 32);
      haloGrad.addColorStop(0, '#7a6a4a'); // added on top of the sky, not over it
      haloGrad.addColorStop(0.3, '#3a3222');
      haloGrad.addColorStop(1, '#000000');
      h2d.fillStyle = haloGrad;
      h2d.fillRect(0, 0, 64, 64);

      const haloTex = ctx.res.tex(new THREE.CanvasTexture(haloCanvas));
      haloTex.colorSpace = THREE.SRGBColorSpace;
      halo = new THREE.Mesh(
        ctx.res.geo(new THREE.PlaneGeometry(9, 9)),
        ctx.res.mat(
          new THREE.MeshBasicMaterial({
            map: haloTex,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
          }),
        ),
      );
      // Parented to the moon, so it follows the moon's slow drift for free.
      halo.position.set(0, 0, -0.05);
      moon.add(halo);
    }

    // A silhouette skyline anchors the horizon and gives the bursts something
    // to be above.
    const silhouetteMat = ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0x1b1436 }));
    const skyline = new THREE.Group();
    const boxGeo = ctx.res.geo(new THREE.BoxGeometry(1, 1, 1));
    const domeGeo = ctx.res.geo(dome(1, 1, ctx.quality.seg(12)));
    const BASE_Y = -3.2;
    const blocks = [];
    for (let i = 0; i < 14; i++) {
      const isRound = ctx.rng.chance(0.25);
      const b = new THREE.Mesh(isRound ? domeGeo : boxGeo, silhouetteMat);
      const w = ctx.rng.range(2.2, 4.4);
      const h = ctx.rng.range(2.5, 7);
      b.scale.set(w, h, 1);
      b.position.set(-26 + i * 4 + ctx.rng.range(-1, 1), h / 2 + BASE_Y, -20);
      skyline.add(b);
      // Only flat-topped blocks take windows: a domed roof bulges forward past
      // the window plane and would swallow them.
      if (!isRound) blocks.push({ x: b.position.x, w, h });
    }
    ctx.world.add(skyline);

    // Lit windows. A handful of warm dots is the difference between a paper
    // cut-out and a town that somebody lives in.
    const windows = [];
    if (ctx.quality.decor) {
      const windowGeo = ctx.res.geo(new THREE.PlaneGeometry(0.3, 0.42));
      const windowMats = [
        ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0xffd98a })),
        ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0xffab5c })),
      ];
      for (const block of blocks) {
        if (windows.length >= 18) break;
        const cols = Math.max(1, Math.min(3, Math.floor(block.w / 1.2)));
        const rows = Math.max(1, Math.min(4, Math.floor(block.h / 1.6)));
        for (let cx = 0; cx < cols; cx++) {
          for (let cy = 0; cy < rows; cy++) {
            // A complete grid reads as a spreadsheet; gaps read as a building.
            if (ctx.rng.chance(0.45)) continue;
            const win = new THREE.Mesh(windowGeo, ctx.rng.pick(windowMats));
            win.position.set(
              block.x + (cx - (cols - 1) / 2) * (block.w / (cols + 0.6)),
              BASE_Y + 0.9 + (cy * (block.h - 1.3)) / rows,
              // Just in front of the block's face, never level with it, or the
              // two coplanar surfaces z-fight into a flicker.
              -19.42,
            );
            win.visible = ctx.rng.chance(0.6);
            windows.push(win);
            skyline.add(win);
          }
        }
      }

      // One window flips at a time. Anything busier competes with the
      // fireworks for the child's attention, which is the one thing the
      // background must never do.
      if (windows.length) {
        ctx.timers.every(1100, () => {
          const win = ctx.rng.pick(windows);
          win.visible = !win.visible;
        });
      }
    }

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

    /**
     * The ignition: a small ring of fat white sparks that snaps outward and is
     * gone in a quarter second, plus one glint at the centre.
     *
     * Deliberately nothing like the shell — brighter, chunkier, weightless and
     * over almost immediately. It is what makes the shell read as having been
     * LIT rather than having simply appeared, and it lands on the origin so a
     * child's eye is already there when the colour arrives.
     */
    function flash(position, scale) {
      const spokes = ctx.quality.decor ? 18 : 10;
      const dir = FLASH_DIR;
      for (let i = 0; i < spokes; i++) {
        const a = (i / spokes) * Math.PI * 2;
        dir.set(Math.cos(a), Math.sin(a), 0);
        ctx.particles.sparks({
          position,
          count: 1,
          color: 0xffffff,
          speed: 11 * scale,
          size: 0.2 * scale,
          life: 0.22,
          // Heavy drag and no gravity: it flies out, stops, and vanishes,
          // instead of drifting down through the shell it just lit.
          gravity: 0,
          drag: 0.16,
          spread: 0,
          direction: dir,
        });
      }
      ctx.particles.sparks({
        position,
        count: 1,
        color: 0xffffff,
        speed: 0.2,
        size: 0.55 * scale,
        life: 0.18,
        gravity: 0,
      });
    }

    function burst(position, scale) {
      const level = engagement.value;
      const pattern = pickPattern(level, ctx.rng);
      const budget = Math.floor(
        Math.min(ctx.quality.particleBudget, 220 + 520 * level) * scale,
      );
      const velocities = PATTERNS[pattern](budget, ctx.rng);
      const color = ctx.rng.pick(BURST_COLORS);
      const speed = (5.5 + 3.5 * level) * scale;
      const feel = SHELL_FEEL[pattern] ?? SHELL_FEEL.default;
      const lengthIsSpeed = SPEED_FROM_LENGTH.has(pattern);

      for (const v of velocities) {
        // Some shells carry per-particle speed in the vector length — the
        // double shell's two rings, the comet's head and tail. ctx.particles
        // normalises `direction`, so that length has to be read off here or it
        // is thrown away.
        const reach = lengthIsSpeed ? Math.hypot(v.x, v.y, v.z) || 1 : 1;
        ctx.particles.sparks({
          position,
          count: 1,
          color: ctx.rng.chance(0.22) ? 0xffffff : color,
          speed: speed * reach * (0.85 + ctx.rng() * 0.3),
          size: 0.13 * scale,
          life: feel.life * (0.8 + ctx.rng() * 0.4),
          gravity: feel.gravity,
          spread: 0,
          direction: v,
        });
      }

      // After the shell, not before it. A big burst can ask for more particles
      // than the pool holds, and the pool recycles its oldest slots — emitting
      // the flash first would let the shell overwrite it on a low-end tablet,
      // which is exactly the device that needs the extra read.
      flash(position, scale);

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
        // Where it was last frame, so the trail can be laid along the gap it
        // covered rather than dropped in one place per frame.
        prev: rocket.position.clone(),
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
      held.set(e.id, { at: ctx.clock.time, point, lastStream: ctx.clock.time, lastGlint: -1 });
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

        // While a finger is down and still, show the charge building. A hold
        // that looks like nothing is a hold a child lets go of, and they would
        // never find the bigger shell at the end of it.
        for (const h of held.values()) {
          h.charge = chargeAmount(ctx.clock.time - h.at);
          // Dragging already answers with a stream of rockets; adding sparks
          // under the finger there would just be noise.
          if (h.streamed) continue;
          if (ctx.clock.time - h.lastGlint < 0.08) continue;
          h.lastGlint = ctx.clock.time;
          ctx.particles.sparks({
            position: h.point,
            count: 1,
            color: 0xfff3dc,
            speed: 0.4 + h.charge * 0.9,
            size: 0.05 + 0.11 * h.charge,
            life: 0.35,
            gravity: 0,
            drag: 0.08,
          });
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

          // Stretched while it is moving fastest — off the ground — and back
          // to a round bead by the top. Squash-and-stretch is what stops the
          // rocket reading as a dot that slides.
          setSquash(s.mesh, -0.34 * (1 - s.t));

          // A trail, not a dot: several sparks laid along the gap the rocket
          // just crossed, smallest and dimmest at the back. One spark per
          // frame leaves visible beads at this speed on a 60fps tablet.
          const beads = ctx.quality.decor ? 3 : 1;
          for (let k = 1; k <= beads; k++) {
            const along = k / beads; // 1 is at the rocket, 0 is where it was
            TRAIL_POS.lerpVectors(s.prev, s.mesh.position, along);
            ctx.particles.sparks({
              position: TRAIL_POS,
              count: 1,
              color: along > 0.66 ? 0xfff3dc : 0xffb43c,
              speed: 0.5,
              size: 0.04 + 0.055 * along,
              life: 0.18 + 0.14 * along,
              gravity: 0.1,
            });
          }
          s.prev.copy(s.mesh.position);
        }

        moon.position.x = -9 + Math.sin(t * 0.04) * 0.6;
        // A halo that breathes very slightly reads as air between the moon and
        // the viewer. Any more than this and it pulses, which pulls the eye
        // away from the fireworks.
        if (halo) halo.scale.setScalar(1 + Math.sin(t * 0.5) * 0.03);
      },
    };
  },
};
