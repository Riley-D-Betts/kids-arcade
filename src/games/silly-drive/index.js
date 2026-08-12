// Silly Drive.
//
// The car is fixed; the world moves toward it. Steer with a finger anywhere in
// the lower part of the screen. There is nothing to hit, nothing to lose, and
// with no input at all the car drives itself and still collects stars.
//
// Two things about the frame of reference, because a lot follows from them:
//
//   The WORLD slides sideways (`ctx.world.position.x = -carX`) so the car can
//   stay in the middle of the screen. Anything that has to hold a fixed place
//   on screen — the star jar — must add carX back every frame.
//
//   The particle pool is parented to the SCENE, not to the sliding world, so
//   every emission has to be lifted out of the world's frame first. Without
//   that, dust from a shoulder rumble appears several car-widths to one side,
//   and only while the child is steering hard, which is exactly when nobody is
//   looking at the shoulder.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox, eyes, dome, teardrop } from '../../art/shapes.js';
import { buildEnvironment } from '../../art/environment.js';
import { pop, collectTo, celebrate, setSquash } from '../../engine/juice.js';
import {
  knobsFor,
  centreX,
  createSteering,
  stepCar,
  propOffset,
  createJar,
  STEER_SURFACE_TOP,
} from './logic.js';

export const MARKER = 'game-chunk-silly-drive';

const SEGMENTS = 44;
const SEG_LEN = 4;

// The jar is a world object pinned in front of the camera rather than a second
// render pass. Keeping it in the scene means a collected star can fly to it
// with the same collectTo() the rest of the arcade uses, in the coordinates it
// already lives in, and it picks up the same light as everything else.
const JAR_DISTANCE = 4.2;
const JAR_INSET_PX = 116;
const FILL_BASE_Y = 0.09;
const FILL_MAX = 0.44;
const JAR_STAR_Y = 0.78;

// Body roll runs on a spring so the car keeps leaning for a moment after the
// wheels turn. Underdamped on purpose: the settle-back is the part that reads.
const LEAN_STIFFNESS = 95;
const LEAN_DAMPING = 10.5;

export default {
  id: 'silly-drive',
  camera: 'road',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.3 });
    const camera = createCamera('road', ctx.layout);

    let knobs = knobsFor(ctx.diff.level);
    const steering = createSteering({ knobs });
    const jar = createJar();

    let travelled = 0;
    let carX = 0;
    let sinceStar = 0;

    // Particle emissions and anything else measured against the camera are in
    // scene space; the game's own objects are in the sliding world.
    const scratch = new THREE.Vector3();
    const sceneAt = (x, y, z) => scratch.set(x - carX, y, z);

    // --- environment ------------------------------------------------------
    const env = buildEnvironment(ctx, 'countryside', { vignette: false, groundRadius: 200 });

    // The preset stands its hill bands 60 and 94 units out. That is well inside
    // this game's draw distance: a ridge at that range cuts the road off two
    // seconds ahead of the car and trees pop out from behind it in mid-screen,
    // which costs the long receding road that makes the game read as speed.
    // Pushed out to the far end of the road they are a horizon again. They are
    // widened at the same time, because the whole world — hills included —
    // slides sideways under a static camera at full steering lock, and the
    // ridge has to still reach both edges of the frame when it does.
    for (const child of env.group.children) {
      if (child === env.sky || child === env.ground) continue;
      child.position.z -= 72;
      child.scale.x *= 1.5;
      child.scale.y *= 1.4;
    }

    // --- road -------------------------------------------------------------
    // A fixed ring of segments whose positions are rewritten on recycle, so
    // nothing allocates after init and there is no float drift over a long
    // session.
    const roadMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0x6b6f76 }));
    const segGeo = ctx.res.geo(new THREE.PlaneGeometry(1, SEG_LEN));
    const segments = [];
    for (let i = 0; i < SEGMENTS; i++) {
      const s = new THREE.Mesh(segGeo, roadMat);
      s.rotation.x = -Math.PI / 2;
      s.position.y = 0.02;
      s.receiveShadow = true;
      ctx.world.add(s);
      segments.push(s);
    }

    // --- props ------------------------------------------------------------
    const propGeo = {
      trunk: ctx.res.geo(new THREE.CylinderGeometry(0.22, 0.28, 1.4, 7)),
      leaves: ctx.res.geo(dome(1.3, 1.6, ctx.quality.seg(12))),
      cow: ctx.res.geo(new THREE.SphereGeometry(0.7, ctx.quality.seg(12), ctx.quality.seg(9))),
    };
    const propMats = {
      trunk: ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.brown })),
      leaves: ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.green })),
      cow: ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.white })),
    };
    const props = [];
    for (let i = 0; i < 20; i++) {
      const g = new THREE.Group();
      if (i % 4 === 3) {
        const cow = new THREE.Mesh(propGeo.cow, propMats.cow);
        cow.scale.set(1.3, 0.9, 0.8);
        cow.position.y = 0.8;
        cow.castShadow = true;
        g.add(cow);
      } else {
        const trunk = new THREE.Mesh(propGeo.trunk, propMats.trunk);
        trunk.position.y = 0.7;
        g.add(trunk);
        const leaves = new THREE.Mesh(propGeo.leaves, propMats.leaves);
        leaves.position.y = 1.5;
        leaves.castShadow = true;
        g.add(leaves);
      }
      g.userData.index = i;
      ctx.world.add(g);
      props.push(g);
    }

    // --- stars ------------------------------------------------------------
    const starGeo = ctx.res.geo(new THREE.CylinderGeometry(0.45, 0.45, 0.16, 5));
    const starMat = ctx.shared.toyMaterial({ color: ctx.palette.yellow, shiny: true });
    const stars = [];

    function spawnStar() {
      const s = new THREE.Mesh(starGeo, starMat);
      const z = -110;
      const dist = travelled + 110;
      s.position.set(
        centreX(dist, knobs.curveAmplitude) + (ctx.rng() - 0.5) * knobs.starSpread * knobs.roadWidth,
        0.8,
        z,
      );
      s.rotation.x = Math.PI / 2;
      s.userData.dist = dist;
      s.userData.collected = false;
      ctx.world.add(s);
      stars.push(s);
    }

    // --- car --------------------------------------------------------------
    const car = new THREE.Group();
    const bodyMat = ctx.shared.toyMaterial({ color: ctx.palette.teal });
    const body = new THREE.Mesh(ctx.res.geo(roundedBox(2.4, 0.9, 3.4, 0.34)), bodyMat);
    body.position.y = 0.85;
    body.castShadow = true;
    car.add(body);
    const cab = new THREE.Mesh(
      ctx.res.geo(roundedBox(1.7, 0.85, 1.5, 0.3)),
      ctx.shared.toyMaterial({ color: ctx.palette.cream }),
    );
    cab.position.set(0, 1.6, -0.2);
    cab.castShadow = true;
    car.add(cab);

    // Eyes that look where the child is steering. Cheap, and it is what turns
    // the car from an object into a character.
    const face = eyes({ radius: 0.24, spacing: 0.52, pupil: 0.12 });
    face.position.set(0, 1.05, 1.72);
    face.userData.geometries.forEach((g) => ctx.res.geo(g));
    face.userData.materials.forEach((m) => ctx.res.mat(m));
    car.add(face);

    // A blink now and then. With no input at all this game plays itself, and a
    // car that never blinks through a minute of that reads as a prop rather
    // than as the character the child is riding with.
    ctx.timers.every(2600, () => {
      if (!ctx.rng.chance(0.7)) return;
      ctx.tween.to({
        from: 0,
        to: 1,
        ms: 170,
        ease: 'linear',
        onUpdate: (k) => {
          const shut = Math.sin(k * Math.PI);
          for (const eye of face.children) eye.scale.y = 1 - shut * 0.88;
        },
        onDone: () => {
          for (const eye of face.children) eye.scale.y = 1;
        },
      });
    });

    const wheelGeo = ctx.res.geo(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12));
    const wheelMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.ink }));
    const wheels = [];
    const steerPivots = [];
    for (const [wx, wz] of [
      [-1.15, 1.1],
      [1.15, 1.1],
      [-1.15, -1.1],
      [1.15, -1.1],
    ]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.rotation.z = Math.PI / 2;
      if (wz > 0) {
        // The front pair turns with the steering. The turn goes on a pivot
        // group rather than on the wheel so that it composes with the rolling
        // spin instead of fighting it for the same Euler.
        const pivot = new THREE.Group();
        pivot.position.set(wx, 0.45, wz);
        pivot.add(w);
        car.add(pivot);
        steerPivots.push(pivot);
      } else {
        w.position.set(wx, 0.45, wz);
        car.add(w);
      }
      wheels.push(w);
    }
    car.position.set(0, 0, 0);
    ctx.world.add(car);

    // --- the silly events -------------------------------------------------
    //
    // Every filled jar sets off the next one in the rotation, so six stars is
    // never rewarded with the same thing twice running. None of them is ever an
    // obstacle: they arch over the road, cross far above the roof, or drift by
    // in the sky. The collision set stays empty.

    const rainbow = new THREE.Group();
    const ARCH = [0xff4d4d, 0xff8c1a, 0xffd400, 0x38d66b, 0x3b8cff, 0xb84dff];
    ARCH.forEach((color, i) => {
      const band = new THREE.Mesh(
        ctx.res.geo(new THREE.TorusGeometry(7 + i * 0.7, 0.34, 8, ctx.quality.seg(28), Math.PI)),
        ctx.res.mat(new THREE.MeshLambertMaterial({ color })),
      );
      rainbow.add(band);
    });
    rainbow.visible = false;
    ctx.world.add(rainbow);
    let rainbowDist = -1;
    let rainbowLit = false;

    function startRainbow() {
      rainbowDist = travelled + 55;
      rainbowLit = false;
      rainbow.visible = true;
    }

    function updateRainbow() {
      if (!rainbow.visible) return;
      const z = -(rainbowDist - travelled) - 6;
      rainbow.position.set(centreX(rainbowDist, knobs.curveAmplitude), 0, z);
      // Passing under the arch is the payoff, so it gets its own moment. The
      // latch keeps it to exactly one, however slowly the car is going.
      if (!rainbowLit && z > -2) {
        rainbowLit = true;
        ctx.audio.play('sparkle', { step: 3 });
        ctx.particles.sparks({
          position: sceneAt(carX, 3.4, 0),
          count: 20,
          color: ARCH,
          speed: 4.5,
          size: 0.14,
          life: 0.7,
          gravity: 0.2,
        });
      }
      if (z > 14) rainbow.visible = false;
    }

    // A flock crossing the road, well above roof height.
    const BIRD_CROSS = 46;
    const birdGeo = {
      body: ctx.res.geo(new THREE.SphereGeometry(0.34, ctx.quality.seg(10), ctx.quality.seg(8))),
      wing: ctx.res.geo(roundedBox(0.9, 0.14, 0.42, 0.06)),
      beak: ctx.res.geo(new THREE.ConeGeometry(0.1, 0.26, ctx.quality.seg(7))),
    };
    const flock = new THREE.Group();
    const birds = [];
    [
      [0, 0, 0],
      [-0.95, -0.12, -0.95],
      [0.95, -0.12, -0.95],
      [-1.9, -0.24, -1.9],
      [1.9, -0.24, -1.9],
    ].forEach((offset, i) => {
      const colour = i === 0 ? ctx.palette.white : ctx.toy[(i * 3) % ctx.toy.length];
      const bird = new THREE.Group();

      const birdBody = new THREE.Mesh(birdGeo.body, ctx.shared.toyMaterial({ color: colour }));
      birdBody.scale.set(0.8, 0.75, 1.5);
      bird.add(birdBody);

      const beak = new THREE.Mesh(
        birdGeo.beak,
        ctx.shared.toyMaterial({ color: ctx.palette.orange }),
      );
      beak.rotation.x = Math.PI / 2;
      beak.position.z = 0.56;
      bird.add(beak);

      const wings = [];
      for (const side of [-1, 1]) {
        // A pivot at the shoulder, so the wing hinges where a wing hinges
        // rather than pinwheeling around the bird's middle.
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.12, 0.06, 0);
        const wing = new THREE.Mesh(birdGeo.wing, ctx.shared.toyMaterial({ color: colour }));
        wing.position.x = side * 0.45;
        pivot.add(wing);
        bird.add(pivot);
        wings.push({ pivot, side });
      }

      bird.position.set(offset[0], offset[1], offset[2]);
      bird.userData.wings = wings;
      bird.userData.phase = i * 0.7;
      flock.add(bird);
      birds.push(bird);
    });
    flock.visible = false;
    ctx.world.add(flock);
    let flockStart = 0;
    let flockDist = 0;
    let flockDir = 1;

    function startBirds() {
      flockStart = travelled;
      flockDist = travelled + 34;
      flockDir = ctx.rng.chance(0.5) ? 1 : -1;
      // The birds are modelled nose-forward on +Z; this aims the whole flock
      // along its crossing.
      flock.rotation.y = flockDir > 0 ? Math.PI / 2 : -Math.PI / 2;
      flock.visible = true;
      ctx.audio.play('sparkle', { step: 2 });
    }

    function updateBirds(t) {
      if (!flock.visible) return;
      // Driven by DISTANCE travelled, not by elapsed time: at every speed the
      // flock then crosses the road just as the car arrives, instead of
      // finishing the crossing far too early on the fast levels.
      const p = (travelled - flockStart) / BIRD_CROSS;
      if (p >= 1) {
        flock.visible = false;
        return;
      }
      flock.position.set(
        centreX(flockDist, knobs.curveAmplitude) + flockDir * (p * 2 - 1) * 26,
        7.2 + Math.sin(t * 1.4) * 0.5,
        -(flockDist - travelled) - 6,
      );
      for (const bird of birds) {
        const flap = Math.sin(t * 9 + bird.userData.phase);
        for (const { pivot, side } of bird.userData.wings) {
          pivot.rotation.z = side * (0.15 + flap * 0.6);
        }
      }
    }

    // A hot-air balloon, drifting across the sky far above the road.
    const balloon = new THREE.Group();
    {
      const envelope = new THREE.Mesh(
        ctx.res.geo(teardrop(1.7, ctx.quality.seg(16))),
        ctx.shared.toyMaterial({ color: ctx.palette.red }),
      );
      balloon.add(envelope);

      const band = new THREE.Mesh(
        ctx.res.geo(new THREE.TorusGeometry(1.62, 0.26, 6, ctx.quality.seg(20))),
        ctx.shared.toyMaterial({ color: ctx.palette.cream }),
      );
      band.rotation.x = Math.PI / 2;
      balloon.add(band);

      // A fat neck instead of ropes: cords thin enough to be right vanish
      // completely at this distance and leave the basket hanging on nothing.
      const neck = new THREE.Mesh(
        ctx.res.geo(new THREE.CylinderGeometry(0.34, 0.24, 0.7, ctx.quality.seg(10))),
        ctx.shared.toyMaterial({ color: ctx.palette.cream }),
      );
      neck.position.y = -2.3;
      balloon.add(neck);

      const basket = new THREE.Mesh(
        ctx.res.geo(roundedBox(0.9, 0.7, 0.9, 0.16)),
        ctx.shared.toyMaterial({ color: ctx.palette.brown }),
      );
      basket.position.y = -2.95;
      balloon.add(basket);
    }
    balloon.visible = false;
    ctx.world.add(balloon);
    let balloonDist = 0;
    let balloonStart = 0;
    let balloonSide = 1;

    function startBalloon() {
      balloonDist = travelled + 95;
      balloonStart = travelled;
      balloonSide = ctx.rng.chance(0.5) ? 1 : -1;
      balloon.visible = true;
      ctx.audio.play('whoosh');
    }

    function updateBalloon(dt, t) {
      if (!balloon.visible) return;
      const z = -(balloonDist - travelled) - 6;
      if (z > 30) {
        balloon.visible = false;
        return;
      }
      balloon.position.set(
        centreX(balloonDist, knobs.curveAmplitude) +
          balloonSide * (9 + (travelled - balloonStart) * 0.05),
        11.5 + Math.sin(t * 0.55) * 0.6,
        z,
      );
      // It turns and sways as it goes. A balloon holding one heading reads as
      // a picture sliding across the sky.
      balloon.rotation.y += dt * 0.2;
      balloon.rotation.z = Math.sin(t * 0.42) * 0.07;
    }

    const EVENTS = [startRainbow, startBirds, startBalloon];
    let eventIndex = 0;

    function startNextEvent() {
      EVENTS[eventIndex]();
      eventIndex = (eventIndex + 1) % EVENTS.length;
    }

    // --- the star jar -----------------------------------------------------
    const jarGroup = new THREE.Group();
    const jarGeo = {
      glass: ctx.res.geo(new THREE.CylinderGeometry(0.3, 0.27, 0.5, ctx.quality.seg(16), 1, true)),
      base: ctx.res.geo(new THREE.CylinderGeometry(0.29, 0.29, 0.08, ctx.quality.seg(16))),
      rim: ctx.res.geo(new THREE.TorusGeometry(0.3, 0.055, 6, ctx.quality.seg(16))),
      fill: ctx.res.geo(new THREE.CylinderGeometry(0.25, 0.235, 1, ctx.quality.seg(14))),
    };
    // Its own material rather than a shared one: the glass needs two-sided,
    // non-depth-writing transparency so the level inside stays visible through
    // the front wall at every angle.
    const glassMat = ctx.res.mat(
      new THREE.MeshPhongMaterial({
        color: 0xdff3ff,
        shininess: 70,
        specular: 0x444444,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const jarGlass = new THREE.Mesh(jarGeo.glass, glassMat);
    jarGlass.position.y = FILL_BASE_Y + 0.25;
    jarGroup.add(jarGlass);

    const jarBase = new THREE.Mesh(
      jarGeo.base,
      ctx.shared.toyMaterial({ color: ctx.palette.cream }),
    );
    jarBase.position.y = 0.04;
    jarGroup.add(jarBase);

    const jarRim = new THREE.Mesh(jarGeo.rim, ctx.shared.toyMaterial({ color: ctx.palette.cream }));
    jarRim.rotation.x = Math.PI / 2;
    jarRim.position.y = FILL_BASE_Y + 0.5;
    jarGroup.add(jarRim);

    // Unit-height, so scale.y IS the level in world units.
    const jarFill = new THREE.Mesh(jarGeo.fill, starMat);
    jarGroup.add(jarFill);

    // A star hovering over the mouth, so a child who cannot read a gauge can
    // still see at a glance what this jar is for. It spins on Y rather than Z
    // because the X tilt is applied last: spinning the other axis would tumble
    // it edge-on to the camera twice a turn instead of keeping it face-on.
    const jarStar = new THREE.Mesh(starGeo, starMat);
    jarStar.rotation.x = Math.PI / 2;
    jarStar.scale.setScalar(0.4);
    jarStar.position.y = JAR_STAR_Y;
    jarGroup.add(jarStar);

    ctx.world.add(jarGroup);

    const jarAnchor = new THREE.Vector3(-2.1, 1.2, 3);
    const jarMouth = new THREE.Vector3();
    let fillShown = 0;
    let fillTarget = 0;

    const camFwd = new THREE.Vector3();
    const camRight = new THREE.Vector3();
    const camUp = new THREE.Vector3();

    /**
     * Park the jar in the bottom-left corner of whatever viewport we have.
     *
     * Built from the camera's own basis rather than from a raycast because this
     * runs before the first render, when the camera's world matrix has not been
     * updated yet and a ray would come back pointing down the -Z axis of
     * nowhere. The insets are in CSS pixels so the jar keeps the same visual
     * margin on any aspect the iPad can hand us.
     */
    function placeJar() {
      const w = ctx.layout.w || 1;
      const h = ctx.layout.h || 1;
      camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
      camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);

      const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * JAR_DISTANCE;
      const halfW = halfH * (camera.aspect || ctx.layout.aspect || 1.33);
      const insetX = Math.min(ctx.layout.safe.l + JAR_INSET_PX, w * 0.4);
      const insetY = Math.min(ctx.layout.safe.b + JAR_INSET_PX, h * 0.4);

      jarAnchor
        .copy(camera.position)
        .addScaledVector(camFwd, JAR_DISTANCE)
        .addScaledVector(camRight, (-1 + (2 * insetX) / w) * halfW)
        .addScaledVector(camUp, (-1 + (2 * insetY) / h) * halfH);
    }
    placeJar();

    /** A star reaching the jar. This is where the jar's count actually moves. */
    function land(star) {
      const i = stars.indexOf(star);
      if (i >= 0) stars.splice(i, 1);
      ctx.world.remove(star);

      const full = jar.add();
      // add() resets the count on the sixth star, so the shown level is snapped
      // full here and then drains — the child sees the jar they just filled.
      fillTarget = full ? 0 : jar.fraction;
      if (full) fillShown = 1;

      pop(ctx, jarGroup, { amount: full ? 0.4 : 0.22, ms: full ? 380 : 240 });
      ctx.particles.sparks({
        position: scratch.set(jarAnchor.x, jarAnchor.y + 0.5, jarAnchor.z),
        count: 8,
        color: [ctx.palette.yellow, ctx.palette.white],
        speed: 1.6,
        size: 0.08,
        life: 0.4,
        gravity: 0.2,
      });

      if (full) {
        ctx.audio.play('cheer');
        celebrate(ctx, sceneAt(carX, 2.2, 0.2), { scale: 1, shake: 0.16 });
        startNextEvent();
        ctx.diff.commit();
        knobs = knobsFor(ctx.diff.level);
      }
    }

    function collect(star) {
      star.userData.collected = true;
      ctx.audio.play('chime', { step: Math.min(jar.held, 7) });
      ctx.particles.sparks({
        position: sceneAt(star.position.x, 1.2, star.position.z),
        count: 12,
        color: [ctx.palette.yellow, ctx.palette.white],
        speed: 3,
        size: 0.11,
        life: 0.5,
      });
      ctx.diff.success();
      // It flies to the jar instead of vanishing, so a two-year-old can see
      // where their star went and why the jar is fuller than it was.
      collectTo(ctx, star, jarMouth, { ms: 620, onDone: () => land(star) });
    }

    // --- input ------------------------------------------------------------
    const heldPointers = new Map();

    ctx.input.onPress((e) => {
      heldPointers.set(e.id, { x: e.x, y: e.y });
      steering.press(e.id, e.x, e.y, ctx.layout, ctx.clock.time);
    });
    ctx.input.onMove((e) => {
      const h = heldPointers.get(e.id);
      if (h) {
        h.x = e.x;
        h.y = e.y;
      }
      steering.move(e.id, e.x);
    });
    const lift = (e) => {
      heldPointers.delete(e.id);
      steering.release(e.id);
    };
    ctx.input.onTap(lift);
    ctx.input.onDragEnd(lift);
    ctx.input.onCancel(lift);

    // The engine drone, steered by speed. Tagged, so teardown stops it.
    const engine = ctx.audio.loop({ wave: 'sawtooth', freq: 92, gain: 0.05, filterHz: 620 });

    let lean = 0;
    let leanVel = 0;
    let rumble = 0;

    return {
      camera,

      resize() {
        placeJar();
      },

      update(dt, t) {
        ctx.diff.tick(dt);

        travelled += knobs.speed * dt;

        const controlling = heldPointers.get(steering.pointerId);
        const userSteer = steering.tick(dt, ctx.clock.time, controlling, ctx.layout);

        const centre = centreX(travelled, knobs.curveAmplitude);
        const moved = stepCar(carX, dt, userSteer, centre, knobs);
        carX = moved.x;

        // The world slides so the car stays put.
        ctx.world.position.x = -carX;
        car.position.x = carX;

        // Roll and yaw come off the spring rather than off the raw steer, so
        // the body lags the wheels going in and overshoots coming back out.
        //
        // The two signs are opposite on purpose: roll banks the car INTO the
        // corner the way a bike does, which is the cartoon read, while yaw
        // points the nose along the direction it is actually travelling. Give
        // them the same sign and the car reads as fishtailing.
        leanVel += ((userSteer - lean) * LEAN_STIFFNESS - leanVel * LEAN_DAMPING) * dt;
        lean += leanVel * dt;
        car.rotation.z = -lean * 0.26;
        car.rotation.y = lean * 0.3;
        for (const pivot of steerPivots) pivot.rotation.y = lean * 0.42;

        // The eyes lead the turn, and the whole face drifts a little after
        // them. It is the cheapest possible "the car meant to do that".
        face.userData.look(lean * 1.6);
        face.position.x = lean * 0.07;

        // Shoulder rumble: a wobble the child can see, never a penalty. The
        // spring in stepCar is already easing the car back to the road.
        rumble = moved.onShoulder ? Math.min(1, rumble + dt * 6) : Math.max(0, rumble - dt * 3.5);
        setSquash(car, Math.sin(t * 33) * 0.085 * rumble, 1);
        // A trace of suspension bob always, and a lot more of it on the verge.
        car.position.y = Math.sin(t * 6.2) * 0.018 + Math.abs(Math.sin(t * 16)) * 0.07 * rumble;

        for (const w of wheels) w.rotation.x -= knobs.speed * dt * 1.4;

        // Road segments recycle through a fixed ring.
        for (let i = 0; i < SEGMENTS; i++) {
          const seg = segments[i];
          const d = travelled + i * SEG_LEN - (travelled % SEG_LEN);
          const z = -(d - travelled) - 6;
          seg.position.set(centreX(d, knobs.curveAmplitude), 0.02, z);
          seg.scale.x = knobs.roadWidth;
        }

        // Props sit strictly outside the drivable band. There is no collision
        // test anywhere in this game; this is why one is not needed.
        for (const p of props) {
          const period = props.length * 9;
          const d = travelled + ((p.userData.index * 9 - (travelled % period)) + period) % period;
          const hash = Math.floor(d / 9) * 2654435761 % 97;
          p.position.set(
            centreX(d, knobs.curveAmplitude) + propOffset(Math.abs(hash), knobs),
            0,
            -(d - travelled) - 6,
          );
        }

        // Stars.
        sinceStar += dt;
        if (sinceStar > 1.1) {
          sinceStar = 0;
          spawnStar();
        }
        for (let i = stars.length - 1; i >= 0; i--) {
          const s = stars[i];
          // A star on its way to the jar has left the road: collectTo owns its
          // position until it lands, and it must not be recycled underneath it.
          if (s.userData.collected) continue;

          s.position.z = -(s.userData.dist - travelled) - 6;
          s.rotation.z += dt * 2.4;
          if (s.position.z > 8) {
            ctx.world.remove(s);
            stars.splice(i, 1);
            continue;
          }
          if (Math.abs(s.position.z) < 2.4) {
            const dx = Math.abs(s.position.x - carX);
            if (dx < knobs.starCollectRadius) collect(s);
          }
        }

        updateRainbow();
        updateBirds(t);
        updateBalloon(dt, t);

        // The jar holds one spot on screen, so it has to cancel the world's
        // slide. jarMouth is handed to collectTo by reference and re-aimed
        // every frame, so a star in flight tracks the jar instead of landing
        // where the jar used to be when the child was steering.
        jarGroup.position.set(jarAnchor.x + carX, jarAnchor.y, jarAnchor.z);
        jarMouth.set(jarGroup.position.x, jarAnchor.y + 0.34, jarAnchor.z);

        fillShown += (fillTarget - fillShown) * Math.min(1, dt * 5);
        const level = Math.max(0.004, fillShown * FILL_MAX);
        jarFill.scale.y = level;
        jarFill.position.y = FILL_BASE_Y + level / 2;
        jarStar.rotation.y += dt * 1.1;
        jarStar.position.y = JAR_STAR_Y + Math.sin(t * 2.2) * 0.045;

        if (moved.onShoulder) {
          ctx.particles.burst({
            position: sceneAt(carX, 0.3, 1),
            count: 2,
            color: ctx.palette.sand,
            speed: 2,
            size: 0.12,
            life: 0.5,
          });
        }

        engine?.set({
          freq: 78 + knobs.speed * 3.2 + Math.abs(userSteer) * 12,
          gain: 0.045,
        });
      },
    };
  },
};
