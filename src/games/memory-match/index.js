// PLACEHOLDER. Replaced by the real game in phase 8.
//
// It exists now so the shell has eight real lazy chunks to load, and so
// verify-dist can prove the code splitting is genuine rather than nominal.
// MARKER is the unique string the bundle check looks for: if it ever appears
// in the entry chunk, the lazy loading has silently collapsed.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox } from '../../art/shapes.js';
import { createParticles } from '../../engine/particles.js';

export const MARKER = 'game-chunk-memory-match';

export default {
  id: 'memory-match',
  camera: 'table',
  night: false,
  difficulty: { levels: 6 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res);
    const camera = createCamera('table', ctx.layout);

    const particles = createParticles({ quality: ctx.quality, res: ctx.res });
    ctx.scene.add(particles.group);

    // A single tappable block. Enough to prove input, picking, audio,
    // particles and the difficulty ramp all reach a real lazy chunk.
    const block = new THREE.Mesh(
      ctx.res.geo(roundedBox(1.6, 1.6, 1.6, 0.22)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.indigo })),
    );
    block.position.set(0, 1.2, 0);
    block.castShadow = true;
    ctx.world.add(block);

    ctx.input.onPress((e) => {
      const hit = ctx.picking.pick(e.x, e.y, [block], 80);
      ctx.audio.play(hit ? 'pop' : 'poof');
      if (!hit) return;
      particles.burst({ position: block.position.clone(), count: 22, color: ctx.toy, speed: 5 });
      ctx.diff.success();
      ctx.diff.commit();
    });

    return {
      camera,
      update(dt, t) {
        particles.update(dt);
        ctx.diff.tick(dt);
        block.rotation.y += dt * 0.5;
        block.rotation.x = Math.sin(t) * 0.15;
      },
    };
  },
};
