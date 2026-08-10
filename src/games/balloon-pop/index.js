// Balloon Pop.
//
// The flagship. Balloons drift up through a bright sky and pop when touched.
// No score, no timer, no way to lose — a balloon that escapes off the top
// leaves happily, with a whoosh and a sparkle, because "you missed one" is not
// a thing this arcade says.
//
// The two rules that make it work for a two-year-old:
//
//   1. It pops on pointerdown AND on a move that crosses the forgiveness
//      radius. Toddlers smear a flat hand across a screen of targets, and a
//      pointerdown-only game goes completely dead for that entire stroke.
//   2. There is ALWAYS at least one balloon on screen. An empty sky gives a
//      small child nothing to act on, which they read as the app being broken.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { teardrop } from '../../art/shapes.js';
import { buildEnvironment } from '../../art/environment.js';
import { pop as juicePop, celebrate, missPuff } from '../../engine/juice.js';
import { knobsFor, createSpawner, createLadder, createPopLimiter } from './logic.js';

export const MARKER = 'game-chunk-balloon-pop';

// The plane balloons live on, in front of the camera. Everything is picked
// against this, so hit radii can be reasoned about in screen pixels.
const PLANE_Z = 0;

function makeBalloon(ctx, color, radius, sharedGeo) {
  const group = new THREE.Group();

  const body = new THREE.Mesh(sharedGeo.body, ctx.shared.toyMaterial({ color }));
  body.scale.setScalar(radius);
  body.castShadow = false;
  group.add(body);

  // The knot. Small, but its absence makes the balloon read as a ball.
  const knot = new THREE.Mesh(sharedGeo.knot, ctx.shared.toyMaterial({ color }));
  knot.position.y = -radius * 1.2;
  knot.scale.setScalar(radius);
  group.add(knot);

  // A flat highlight sells the latex. Unlit, so it stays bright at any angle.
  // Tucked well inside the silhouette. At 0.62 of the radius the highlight
  // pokes out past the balloon's edge and reads as a white blob stuck to it.
  const shine = new THREE.Mesh(
    sharedGeo.shine,
    ctx.shared.flatMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }),
  );
  shine.position.set(-radius * 0.3, radius * 0.44, radius * 0.86);
  shine.scale.setScalar(radius * 0.78);
  group.add(shine);

  group.userData.radius = radius;
  group.userData.color = color;
  return group;
}

export default {
  id: 'balloon-pop',
  camera: 'sky',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    // The sky preset looks horizontally, so balloons present their front faces
    // to the camera and the standard key barely reaches them. Without the fill
    // a red balloon renders as dark brick and the clouds as dirty grey.
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.34 });
    const camera = createCamera('sky', ctx.layout);

    // --- environment ------------------------------------------------------
    buildEnvironment(ctx, 'meadow', { groundRadius: 90, vignette: false });

    // Cloud clusters, layered at two depths so the sky has parallax rather
    // than being a single flat band of shapes.
    const cloudGeo = ctx.res.geo(new THREE.SphereGeometry(1, ctx.quality.seg(14), ctx.quality.seg(10)));
    const cloudMat = ctx.res.mat(
      new THREE.MeshLambertMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 0.55,
      }),
    );
    const clouds = [];
    if (ctx.quality.decor) {
      for (let i = 0; i < 7; i++) {
        const far = i % 2 === 1;
        const cloud = new THREE.Group();
        for (let j = 0; j < 3; j++) {
          const puff = new THREE.Mesh(cloudGeo, cloudMat);
          puff.position.set((j - 1) * 1.5, ctx.rng.range(-0.25, 0.25), 0);
          puff.scale.set(ctx.rng.range(1.3, 2.1), ctx.rng.range(0.85, 1.15), 1);
          cloud.add(puff);
        }
        cloud.position.set(ctx.rng.range(-26, 26), ctx.rng.range(11, 22), far ? -34 : -20);
        cloud.scale.setScalar(far ? 1.15 : 0.75);
        cloud.userData.drift = ctx.rng.range(0.18, 0.42) * (far ? 0.5 : 1) * (ctx.rng.chance(0.5) ? 1 : -1);
        ctx.world.add(cloud);
        clouds.push(cloud);
      }
    }

    // --- balloons ---------------------------------------------------------
    const sharedGeo = {
      body: ctx.res.geo(teardrop(1, ctx.quality.seg(20))),
      knot: ctx.res.geo(new THREE.ConeGeometry(0.16, 0.26, ctx.quality.seg(8))),
      shine: ctx.res.geo(new THREE.CircleGeometry(0.2, ctx.quality.seg(12))),
    };

    const balloons = [];
    let knobs = knobsFor(ctx.diff.level);
    const spawner = createSpawner({ knobs });
    const ladder = createLadder();
    const limiter = createPopLimiter();

    // The real visible bounds at the balloon plane, taken by projecting the
    // screen corners.
    //
    // worldRectAt gives only a width and a height, which silently assumes the
    // visible area is centred on the world origin. The sky camera looks at
    // (0, 7, 0), so it is not: using the raw height meant balloons spawned
    // eight units below the bottom of the screen and "escaped" in the middle
    // of it, which looked like they were vanishing at random.
    const dist = camera.position.z - PLANE_Z;
    let view = { minX: -8, maxX: 8, minY: -8, maxY: 8, w: 16, h: 16 };

    function measure() {
      const topLeft = ctx.picking.planeZ(0, 0, dist);
      const bottomRight = ctx.picking.planeZ(ctx.layout.w, ctx.layout.h, dist);
      if (!topLeft || !bottomRight) return;
      view = {
        minX: Math.min(topLeft.x, bottomRight.x),
        maxX: Math.max(topLeft.x, bottomRight.x),
        minY: Math.min(topLeft.y, bottomRight.y),
        maxY: Math.max(topLeft.y, bottomRight.y),
      };
      view.w = view.maxX - view.minX;
      view.h = view.maxY - view.minY;
    }
    measure();

    function spawn() {
      const color = ctx.rng.pick(ctx.toy);
      const b = makeBalloon(ctx, color, knobs.radius, sharedGeo);
      // Spawn just below the visible band and travel to just above it.
      b.position.set(
        ctx.rng.range(view.minX + view.w * 0.08, view.maxX - view.w * 0.08),
        view.minY - knobs.radius * 2.2,
        PLANE_Z,
      );
      b.userData.speed = knobs.riseSpeed * ctx.rng.range(0.85, 1.15) * view.h * 0.34;
      b.userData.swayAmp = knobs.sway;
      b.userData.swayPhase = ctx.rng.range(0, Math.PI * 2);
      b.userData.baseX = b.position.x;
      b.userData.squash = 0;
      ctx.world.add(b);
      balloons.push(b);
    }

    function removeBalloon(b) {
      const i = balloons.indexOf(b);
      if (i >= 0) balloons.splice(i, 1);
      ctx.world.remove(b);
      // Geometry and materials are shared; only the group goes.
    }

    function pop(b, nowS) {
      const step = ladder.next(nowS);
      ctx.audio.play('pop');
      ctx.audio.play('chime', { step });

      // Three layers: chunky latex scraps, a bright flash, and a slow ring
      // that hangs in the air after the fast layers are gone.
      celebrate(ctx, b.position.clone(), {
        colors: [b.userData.color, ctx.palette.white, ctx.palette.yellow],
        scale: 0.85,
        shake: 0.22,
      });

      // Every other balloon flinches away from the pop. Cheap, and it makes
      // the sky feel like one connected space rather than separate sprites.
      for (const other of balloons) {
        if (other === b) continue;
        const away = other.position.clone().sub(b.position);
        const d = away.length() || 1;
        away.multiplyScalar(0.35 / d);
        other.userData.nudgeX = (other.userData.nudgeX ?? 0) + away.x;
        other.userData.nudgeY = (other.userData.nudgeY ?? 0) + away.y;
        // A wobble as well as a shove: the shove alone reads as sliding, the
        // squash reads as being blown by the pop.
        other.userData.wobble = Math.min(1, (other.userData.wobble ?? 0) + 0.7 / d);
      }

      removeBalloon(b);

      ctx.diff.success();
      // Round boundary: a level change here can only affect balloons that do
      // not exist yet, so nothing resizes under a finger.
      if (ctx.diff.commit()) knobs = knobsFor(ctx.diff.level);
      spawner.setKnobs(knobs);
    }

    /** A tap that hit nothing. Acknowledged, never ignored. */
    function missRing(x, y) {
      const point = ctx.picking.planeZ(x, y, dist);
      if (!point) return;
      ctx.audio.play('poof');
      missPuff(ctx, point);
    }

    function tryPop(e) {
      const nowS = ctx.clock.time;
      if (!limiter.allow(e.id, nowS)) return false;
      const hit = ctx.picking.pick(e.x, e.y, balloons, knobs.forgivenessPx);
      if (!hit) return false;
      pop(hit, nowS);
      return true;
    }

    ctx.input.onPress((e) => {
      if (!tryPop(e)) missRing(e.x, e.y);
    });

    // The smear. This is what makes the game work for the youngest child.
    ctx.input.onMove((e) => {
      tryPop(e);
    });

    ctx.input.onTap((e) => limiter.release(e.id));
    ctx.input.onCancel((e) => limiter.release(e.id));

    // Seed the sky so the first frame is never empty.
    for (let i = 0; i < 2; i++) {
      spawn();
      balloons[i].position.y = ctx.rng.range(view.minY + view.h * 0.15, view.minY + view.h * 0.55);
    }

    return {
      camera,

      resize() {
        measure();
      },

      update(dt, t) {
        ctx.diff.tick(dt);

        for (let i = 0; i < spawner.step(dt, balloons.length); i++) spawn();

        for (let i = balloons.length - 1; i >= 0; i--) {
          const b = balloons[i];
          b.position.y += b.userData.speed * dt;

          // Sway, plus any flinch from a nearby pop, damped back to zero.
          b.userData.nudgeX = (b.userData.nudgeX ?? 0) * (1 - dt * 3);
          b.userData.nudgeY = (b.userData.nudgeY ?? 0) * (1 - dt * 3);
          b.position.x =
            b.userData.baseX +
            Math.sin(t * 0.5 + b.userData.swayPhase) * b.userData.swayAmp * view.w * 0.06 +
            b.userData.nudgeX;
          b.position.y += b.userData.nudgeY * dt;

          // A slow tilt, so a balloon never looks like it is on rails, plus a
          // faint breathing squash so it reads as inflated rather than solid.
          b.rotation.z = Math.sin(t * 0.9 + b.userData.swayPhase) * 0.09;
          const wob = b.userData.wobble ?? 0;
          if (wob > 0) b.userData.wobble = Math.max(0, wob - dt * 2.2);
          const breathe = Math.sin(t * 1.7 + b.userData.swayPhase) * 0.018;
          const shove = wob > 0 ? Math.sin(t * 26) * 0.13 * wob : 0;
          const sq = breathe + shove;
          b.scale.set(1 / Math.sqrt(1 - sq), 1 - sq, 1 / Math.sqrt(1 - sq));

          if (b.position.y > view.maxY + b.userData.radius * 2.2) {
            // Escaped. This is a happy ending, not a failure — no struggle is
            // recorded and the sound is a cheerful whoosh.
            ctx.audio.play('whoosh');
            ctx.particles.sparks({
              position: b.position.clone(),
              count: 10,
              color: [b.userData.color, ctx.palette.white],
              speed: 2.5,
              size: 0.1,
              life: 0.6,
              gravity: -0.15,
            });
            removeBalloon(b);
          }
        }

        for (const cloud of clouds) {
          cloud.position.x += cloud.userData.drift * dt;
          if (cloud.position.x > 22) cloud.position.x = -22;
          if (cloud.position.x < -22) cloud.position.x = 22;
        }
      },
    };
  },
};
