// Silly Drive.
//
// The car is fixed; the world moves toward it. Steer with a finger anywhere in
// the lower part of the screen. There is nothing to hit, nothing to lose, and
// with no input at all the car drives itself and still collects stars.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox, eyes, dome } from '../../art/shapes.js';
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

    const grass = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(400, 400)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.grass })),
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.z = -60;
    grass.receiveShadow = true;
    ctx.world.add(grass);

    const sky = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(400, 120)),
      ctx.res.mat(new THREE.MeshBasicMaterial({ color: ctx.palette.sky })),
    );
    sky.position.set(0, 40, -170);
    ctx.world.add(sky);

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

    const wheelGeo = ctx.res.geo(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12));
    const wheelMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.ink }));
    const wheels = [];
    for (const [wx, wz] of [
      [-1.15, 1.1],
      [1.15, 1.1],
      [-1.15, -1.1],
      [1.15, -1.1],
    ]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, 0.45, wz);
      car.add(w);
      wheels.push(w);
    }
    car.position.set(0, 0, 0);
    ctx.world.add(car);

    // --- the silly event: a rainbow arch ----------------------------------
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

    return {
      camera,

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
        car.rotation.z = -userSteer * 0.12;
        car.rotation.y = -userSteer * 0.18;
        face.userData.look(userSteer);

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
          s.position.z = -(s.userData.dist - travelled) - 6;
          s.rotation.z += dt * 2.4;
          if (s.position.z > 8) {
            ctx.world.remove(s);
            stars.splice(i, 1);
            continue;
          }
          if (Math.abs(s.position.z) < 2.4) {
            const dx = Math.abs(s.position.x - carX);
            if (dx < knobs.starCollectRadius) {
              ctx.audio.play('chime', { step: Math.min(jar.held, 7) });
              ctx.particles.sparks({
                position: new THREE.Vector3(s.position.x, 1.2, s.position.z),
                count: 12,
                color: [ctx.palette.yellow, ctx.palette.white],
                speed: 3,
                size: 0.11,
                life: 0.5,
              });
              ctx.world.remove(s);
              stars.splice(i, 1);
              ctx.diff.success();
              if (jar.add()) {
                // The silly event.
                rainbowDist = travelled + 55;
                rainbow.visible = true;
                ctx.audio.play('cheer');
                ctx.cam.shake(0.16, 200, performance.now());
                ctx.diff.commit();
                knobs = knobsFor(ctx.diff.level);
              }
            }
          }
        }

        if (rainbow.visible) {
          const z = -(rainbowDist - travelled) - 6;
          rainbow.position.set(centreX(rainbowDist, knobs.curveAmplitude), 0, z);
          if (z > 14) rainbow.visible = false;
        }

        if (moved.onShoulder) {
          ctx.particles.burst({
            position: new THREE.Vector3(carX, 0.3, 1),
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
