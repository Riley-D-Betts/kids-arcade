// Two throwaway "games" used to exercise the mount/unmount path before any
// real game exists. They deliberately allocate the things that leak in
// practice — per-instance geometries, per-instance materials, a canvas
// texture, timers, tweens and an event listener — so the leak test is
// measuring something worth measuring.
//
// Phase 6 deletes these once the real registry exists.

import * as THREE from 'three';
import { PALETTE, TOY } from '../art/palette.js';

function makeCamera(kind) {
  const cam = new THREE.PerspectiveCamera(kind === 'wide' ? 55 : 42, 1, 0.1, 200);
  cam.position.set(0, kind === 'wide' ? 4 : 2.5, kind === 'wide' ? 12 : 7);
  cam.lookAt(0, 1, 0);
  return cam;
}

function lights(scene) {
  scene.add(new THREE.HemisphereLight(0xbfe9ff, 0xffe9c8, 0.45));
  const key = new THREE.DirectionalLight(0xffffff, 0.7);
  key.position.set(4, 8, 5);
  scene.add(key);
}

/** Spinning blocks. Allocates one geometry and one material per block. */
export const blocks = {
  id: 'dummy-blocks',
  create(ctx) {
    lights(ctx.scene);
    const camera = makeCamera('near');

    const group = new THREE.Group();
    ctx.world.add(group);

    const cubes = [];
    for (let i = 0; i < 12; i++) {
      // Per-instance on purpose: this is what a naive game does, and what the
      // pool has to catch.
      const geo = ctx.res.geo(new THREE.BoxGeometry(0.8, 0.8, 0.8));
      const mat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.toy[i % TOY.length] }));
      const mesh = new THREE.Mesh(geo, mat);
      const a = (i / 12) * Math.PI * 2;
      mesh.position.set(Math.cos(a) * 3, 1 + Math.sin(a * 2) * 0.5, Math.sin(a) * 3);
      group.add(mesh);
      cubes.push(mesh);
    }

    // Tap anything to hear the ladder walk up, then reset. Lets the audio
    // engine be checked by ear on the actual iPad, which is the only place the
    // interesting failures happen.
    let step = 0;
    let lastTap = -Infinity;
    ctx.input.onPress((e) => {
      if (ctx.clock.time - lastTap > 1.5) step = 0;
      lastTap = ctx.clock.time;
      ctx.audio.play('pop');
      ctx.audio.play('chime', { step });
      step = (step + 1) % 8;
      const hit = ctx.picking.pick(e.x, e.y, cubes, 60);
      if (hit) hit.scale.setScalar(1.35);
    });

    ctx.timers.every(500, () => {
      group.scale.setScalar(1 + (ctx.rng() - 0.5) * 0.06);
    });
    ctx.tween.to({ from: 0, to: 1, ms: 800, onUpdate: (v) => (group.position.y = v * 0.2) });
    ctx.res.listener(window, 'arcade:noop', () => {});

    return {
      camera,
      update(dt) {
        group.rotation.y += dt * 0.4;
        for (let i = 0; i < cubes.length; i++) {
          cubes[i].rotation.x += dt * (0.3 + i * 0.02);
          // Ease any tapped cube back to normal size.
          const s = cubes[i].scale.x;
          if (s > 1) cubes[i].scale.setScalar(Math.max(1, s - dt * 1.6));
        }
      },
    };
  },
};

/** A textured disc. Allocates a CanvasTexture, the classic forgotten leak. */
export const disc = {
  id: 'dummy-disc',
  create(ctx) {
    lights(ctx.scene);
    const camera = makeCamera('wide');

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const g = canvas.getContext('2d');
    g.fillStyle = '#' + PALETTE.cream.toString(16).padStart(6, '0');
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 24; i++) {
      g.fillStyle = '#' + TOY[i % TOY.length].toString(16).padStart(6, '0');
      g.beginPath();
      g.arc(ctx.rng() * 256, ctx.rng() * 256, 8 + ctx.rng() * 18, 0, Math.PI * 2);
      g.fill();
    }

    const tex = ctx.res.tex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;

    const geo = ctx.res.geo(new THREE.CircleGeometry(4, ctx.quality.seg(48)));
    const mat = ctx.res.mat(new THREE.MeshLambertMaterial({ map: tex }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 1.5;
    ctx.world.add(mesh);

    // Deliberately NOT registered with the pool, so the teardown sweep has
    // something to catch. A real game should always register.
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(4.4, 0.12, 8, 48),
      new THREE.MeshLambertMaterial({ color: PALETTE.ink }),
    );
    ring.position.y = 1.5;
    ctx.world.add(ring);

    return {
      camera,
      update(dt) {
        mesh.rotation.z += dt * 0.3;
        ring.rotation.z -= dt * 0.2;
      },
    };
  },
};

export const DUMMIES = [blocks, disc];
