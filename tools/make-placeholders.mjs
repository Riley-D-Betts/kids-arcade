// One-shot generator for the eight placeholder game chunks.
//
// They exist so the shell has eight real lazy chunks to load in phase 6, and
// so verify-dist can prove the code splitting is genuine rather than nominal,
// before any real game is written. Phases 7-9 replace them one at a time.
//
// Delete this file once all eight are real.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const GAMES = [
  { id: 'balloon-pop', camera: 'sky', night: false, difficulty: '{ levels: 5 }', color: 'red', phase: 7 },
  { id: 'fireworks', camera: 'sky', night: true, difficulty: 'null', color: 'yellow', phase: 7 },
  { id: 'memory-match', camera: 'table', night: false, difficulty: '{ levels: 6 }', color: 'indigo', phase: 8 },
  { id: 'counting-zoo', camera: 'table', night: false, difficulty: '{ levels: 5 }', color: 'green', phase: 8 },
  { id: 'fish-catch', camera: 'tank', night: false, difficulty: '{ levels: 5 }', color: 'teal', phase: 9 },
  { id: 'shape-sorter', camera: 'table', night: false, difficulty: '{ levels: 4 }', color: 'blue', phase: 9 },
  { id: 'silly-drive', camera: 'road', night: false, difficulty: '{ levels: 5 }', color: 'orange', phase: 9 },
  { id: 'color-mixer', camera: 'table', night: false, difficulty: '{ levels: 5 }', color: 'purple', phase: 9 },
];

for (const g of GAMES) {
  const dir = join(root, 'src', 'games', g.id);
  mkdirSync(dir, { recursive: true });

  const rig = g.night
    ? 'applyNightRig(ctx.scene);'
    : 'applyStandardRig(ctx.scene, ctx.quality, ctx.res);';
  const rigImport = g.night ? 'applyNightRig' : 'applyStandardRig';
  const blockY = g.camera === 'sky' ? '6.5' : '1.2';

  writeFileSync(
    join(dir, 'index.js'),
    `// PLACEHOLDER. Replaced by the real game in phase ${g.phase}.
//
// It exists now so the shell has eight real lazy chunks to load, and so
// verify-dist can prove the code splitting is genuine rather than nominal.
// MARKER is the unique string the bundle check looks for: if it ever appears
// in the entry chunk, the lazy loading has silently collapsed.

import * as THREE from 'three';
import { ${rigImport} } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox } from '../../art/shapes.js';
import { createParticles } from '../../engine/particles.js';

export const MARKER = 'game-chunk-${g.id}';

export default {
  id: '${g.id}',
  camera: '${g.camera}',
  night: ${g.night},
  difficulty: ${g.difficulty},

  create(ctx) {
    ${rig}
    const camera = createCamera('${g.camera}', ctx.layout);

    const particles = createParticles({ quality: ctx.quality, res: ctx.res });
    ctx.scene.add(particles.group);

    // A single tappable block. Enough to prove input, picking, audio,
    // particles and the difficulty ramp all reach a real lazy chunk.
    const block = new THREE.Mesh(
      ctx.res.geo(roundedBox(1.6, 1.6, 1.6, 0.22)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.${g.color} })),
    );
    block.position.set(0, ${blockY}, 0);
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
`,
  );
}

console.log(`wrote ${GAMES.length} placeholder game chunks`);
