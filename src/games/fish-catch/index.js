// Fish Catch.
//
// A front-viewed tank. Drag a net through the water to scoop fish; a tap
// lunges, so a child who does not drag can still play. The bucket fills to
// six, tips over, giggles, and pours them back — endless and guilt-free.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import {
  knobsFor,
  hoopCentre,
  stepFish,
  isCaught,
  createBucket,
  LUNGE_MULTIPLIER,
  PUFF_DISTANCE,
  SPECIES,
} from './logic.js';

export const MARKER = 'game-chunk-fish-catch';

const PLANE_Z = 0;

const FISH_COLORS = {
  goldfish: 0xff8c1a,
  guppy: 0x18c6c6,
  angelfish: 0xffd400,
  pufferfish: 0xff5fa2,
};

function makeFish(ctx, species, geo) {
  const g = new THREE.Group();
  const mat = ctx.shared.toyMaterial({ color: FISH_COLORS[species] });

  const body = new THREE.Mesh(geo.body, mat);
  body.scale.set(1.25, 0.92, 0.75);
  g.add(body);

  const tail = new THREE.Mesh(geo.fin, mat);
  tail.rotation.z = Math.PI / 2;
  tail.position.x = -0.52;
  tail.scale.set(1, 1, 0.35);
  g.add(tail);
  g.userData.tail = tail;

  const dorsal = new THREE.Mesh(geo.fin, mat);
  dorsal.position.y = 0.3;
  dorsal.scale.set(0.6, 0.5, 0.25);
  g.add(dorsal);

  const eye = new THREE.Mesh(geo.eye, ctx.shared.flatMaterial({ color: 0xffffff }));
  eye.position.set(0.22, 0.1, 0.2);
  g.add(eye);
  const pupil = new THREE.Mesh(geo.pupil, ctx.shared.flatMaterial({ color: 0x2e3440 }));
  pupil.position.set(0.26, 0.11, 0.27);
  g.add(pupil);

  g.userData.species = species;
  return g;
}

export default {
  id: 'fish-catch',
  camera: 'tank',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.3 });
    const camera = createCamera('tank', ctx.layout);

    let knobs = knobsFor(ctx.diff.level);
    const bucket = createBucket();

    // --- tank -------------------------------------------------------------
    const water = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(60, 40)),
      ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0x2ea8d8 })),
    );
    water.position.set(0, 2, -8);
    ctx.world.add(water);

    // A shallow strip, not a beach. At 8 units tall it filled the bottom
    // 40% of the screen and squeezed every fish into the upper half.
    const sand = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(60, 3)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.sand })),
    );
    sand.position.set(0, -5.6, -6);
    ctx.world.add(sand);

    // Swaying seaweed. Decor only — the first thing dropped on a weak device.
    const weeds = [];
    if (ctx.quality.decor) {
      const weedGeo = ctx.res.geo(new THREE.CapsuleGeometry(0.16, 2.4, 3, 8));
      const weedMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.green }));
      for (let i = 0; i < 7; i++) {
        const w = new THREE.Mesh(weedGeo, weedMat);
        w.position.set(ctx.rng.range(-13, 13), -4.6 + ctx.rng.range(0, 0.5), -5.5);
        w.scale.y = ctx.rng.range(0.7, 1.5);
        w.userData.phase = ctx.rng.range(0, Math.PI * 2);
        ctx.world.add(w);
        weeds.push(w);
      }
    }

    // --- fish -------------------------------------------------------------
    const fishGeo = {
      body: ctx.res.geo(new THREE.SphereGeometry(0.42, ctx.quality.seg(14), ctx.quality.seg(11))),
      fin: ctx.res.geo(new THREE.ConeGeometry(0.3, 0.42, ctx.quality.seg(4))),
      eye: ctx.res.geo(new THREE.SphereGeometry(0.1, 8, 6)),
      pupil: ctx.res.geo(new THREE.SphereGeometry(0.05, 6, 5)),
    };

    let bounds = { minX: -9, maxX: 9, minY: -3, maxY: 5 };
    const fish = [];

    function measure() {
      const dist = camera.position.z - PLANE_Z;
      const tl = ctx.picking.planeZ(0, 0, dist);
      const br = ctx.picking.planeZ(ctx.layout.w, ctx.layout.h, dist);
      if (!tl || !br) return;
      const pad = 1.2;
      bounds = {
        minX: Math.min(tl.x, br.x) + pad,
        maxX: Math.max(tl.x, br.x) - pad,
        minY: Math.min(tl.y, br.y) + pad,
        maxY: Math.max(tl.y, br.y) - pad,
      };
    }
    measure();

    function spawnFish() {
      const species = ctx.rng.pick(SPECIES);
      const mesh = makeFish(ctx, species, fishGeo);
      const state = {
        x: ctx.rng.range(bounds.minX, bounds.maxX),
        y: ctx.rng.range(bounds.minY, bounds.maxY),
        vx: ctx.rng.range(-1, 1) * knobs.fishSpeed,
        vy: ctx.rng.range(-0.4, 0.4) * knobs.fishSpeed,
        puff: 0,
      };
      mesh.position.set(state.x, state.y, PLANE_Z);
      ctx.world.add(mesh);
      fish.push({ mesh, state });
    }

    function refill() {
      while (fish.length < knobs.fishCount) spawnFish();
    }
    refill();

    // --- net --------------------------------------------------------------
    const HOOP_R = 1.05;
    const net = new THREE.Group();
    const hoop = new THREE.Mesh(
      ctx.res.geo(new THREE.TorusGeometry(HOOP_R, 0.1, 8, ctx.quality.seg(22))),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.cream })),
    );
    net.add(hoop);
    // A wireframe cone is a perfect net bag for no cost at all.
    const bag = new THREE.Mesh(
      ctx.res.geo(new THREE.ConeGeometry(HOOP_R, 1.5, 12, 3, true)),
      ctx.res.mat(new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.7 })),
    );
    bag.rotation.x = Math.PI;
    bag.position.y = 0.75;
    net.add(bag);
    // The handle points DOWN, back toward the finger.
    const handle = new THREE.Mesh(
      ctx.res.geo(new THREE.CylinderGeometry(0.08, 0.08, 1.5, 8)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.brown })),
    );
    handle.position.y = -0.95;
    net.add(handle);
    net.position.set(0, 0, 1);
    net.visible = false;
    ctx.world.add(net);

    let netTarget = new THREE.Vector2(0, 0);
    let lunge = 0;
    let hasTouch = false;

    function touchToWorld(x, y) {
      return ctx.picking.planeZ(x, y, camera.position.z - PLANE_Z);
    }

    function moveNet(x, y) {
      const p = touchToWorld(x, y);
      if (!p) return;
      const c = hoopCentre(p.x, p.y, HOOP_R);
      netTarget.set(c.x, c.y);
      hasTouch = true;
      net.visible = true;
    }

    ctx.input.onPress((e) => {
      moveNet(e.x, e.y);
      // Snap on first contact rather than easing in from wherever it was.
      net.position.set(netTarget.x, netTarget.y, 1);
      // A tap lunges, so a child who presses instead of dragging still catches.
      lunge = 1;
      ctx.audio.play('whoosh');
    });
    ctx.input.onMove((e) => moveNet(e.x, e.y));
    ctx.input.onTap(() => {
      hasTouch = false;
    });
    ctx.input.onDragEnd(() => {
      hasTouch = false;
    });
    ctx.input.onCancel(() => {
      hasTouch = false;
    });

    function catchFish(entry, index) {
      ctx.world.remove(entry.mesh);
      fish.splice(index, 1);

      ctx.audio.play('pop');
      ctx.audio.play('chime', { step: Math.min(bucket.held, 7) });
      ctx.particles.sparks({
        position: entry.mesh.position.clone(),
        count: 14,
        color: [ctx.palette.white, FISH_COLORS[entry.mesh.userData.species]],
        speed: 3,
        size: 0.1,
        life: 0.5,
        gravity: 0.1,
      });

      ctx.diff.success();

      if (bucket.add()) {
        // Tipped over. Everything comes back, with a laugh.
        ctx.audio.play('cheer');
        ctx.particles.burst({
          position: new THREE.Vector3(bounds.maxX - 1.5, bounds.minY + 1.5, 0),
          count: 34,
          color: ctx.toy,
          speed: 5,
          size: 0.18,
        });
        ctx.cam.shake(0.24, 200, performance.now());
        ctx.diff.commit();
        knobs = knobsFor(ctx.diff.level);
      }
      refill();
    }

    return {
      camera,

      resize() {
        measure();
      },

      update(dt, t) {
        ctx.diff.tick(dt);

        // Net follows with the level's lag. Zero lag is exact tracking, which
        // is what the youngest child needs.
        if (hasTouch) {
          const k = knobs.netLag > 0 ? Math.min(1, dt / knobs.netLag) : 1;
          net.position.x += (netTarget.x - net.position.x) * k;
          net.position.y += (netTarget.y - net.position.y) * k;
        }
        if (lunge > 0) lunge = Math.max(0, lunge - dt * 4);
        const radius = knobs.catchRadius * (1 + lunge * (LUNGE_MULTIPLIER - 1));
        net.scale.setScalar(1 + lunge * 0.18);

        const hoopPos = { x: net.position.x, y: net.position.y };

        for (let i = fish.length - 1; i >= 0; i--) {
          const entry = fish[i];
          entry.state = stepFish(entry.state, dt, bounds, knobs, hasTouch ? hoopPos : null);
          const s = entry.state;

          entry.mesh.position.set(s.x, s.y, PLANE_Z);
          // Face the direction of travel, and wag.
          entry.mesh.rotation.y = s.vx >= 0 ? 0 : Math.PI;
          entry.mesh.userData.tail.rotation.y = Math.sin(t * 9 + i) * 0.5;

          // A pufferfish inflates when the net gets close, so every near-miss
          // is a joke rather than a failure.
          if (entry.mesh.userData.species === 'pufferfish') {
            const near = hasTouch && Math.hypot(s.x - hoopPos.x, s.y - hoopPos.y) < PUFF_DISTANCE;
            const want = near ? 1.6 : 1;
            const cur = entry.mesh.scale.x;
            entry.mesh.scale.setScalar(cur + (want - cur) * Math.min(1, dt * 8));
            if (near && !entry.state.puffed) {
              entry.state.puffed = true;
              ctx.audio.play('boing');
            } else if (!near) {
              entry.state.puffed = false;
            }
          }

          if (hasTouch && isCaught(s, hoopPos, radius)) catchFish(entry, i);
        }

        for (const w of weeds) {
          w.rotation.z = Math.sin(t * 1.1 + w.userData.phase) * 0.16;
        }
      },
    };
  },
};
