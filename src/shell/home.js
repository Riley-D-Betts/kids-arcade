// The home screen: eight tiles in a 4x2 grid, rendered in 3D like everything
// else so it lights and animates consistently with the games.
//
// No text anywhere. No titles, no labels, no "choose a game". The child cannot
// read, so the icon IS the name — which is also why each icon is built from
// the same primitives as its game rather than being a symbol for it.

import * as THREE from 'three';
import { PALETTE } from '../art/palette.js';
import { roundedBox } from '../art/shapes.js';
import { applyStandardRig } from '../art/lighting.js';
import { createCamera } from '../art/camera-rig.js';
import { GAMES } from '../games/registry.js';

const COLS = 4;
const ROWS = 2;
const TILE = 2.5;
const GAP = 0.55;

export const home = {
  id: 'home',
  camera: 'ortho',
  difficulty: null,

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res);

    // The home screen needs its own fill light, unlike every game.
    //
    // The standard rig's key sits high and to the side, which is right when
    // the camera looks DOWN at objects and sees their top faces. Here the
    // camera is orthographic and head-on, so it sees nothing but front faces —
    // which that key barely reaches. Without this the entire grid renders as
    // muted, dirty versions of the palette, and the first thing a child sees
    // looks like the app is broken.
    const fill = new THREE.DirectionalLight(0xffffff, 0.55);
    fill.position.set(0.6, 1.4, 6);
    ctx.scene.add(fill);
    ctx.scene.add(fill.target);

    const camera = createCamera('ortho', ctx.layout);
    // Fit the grid with margin, so a tile is never under the home button or
    // clipped by a safe-area inset.
    camera.userData.height = ROWS * TILE + (ROWS - 1) * GAP + 3.4;

    const tiles = [];
    const spanX = COLS * TILE + (COLS - 1) * GAP;
    const spanY = ROWS * TILE + (ROWS - 1) * GAP;

    const plateGeo = ctx.res.geo(roundedBox(TILE, TILE, 0.42, 0.34));
    const wellGeo = ctx.res.geo(roundedBox(TILE * 0.76, TILE * 0.76, 0.06, 0.22));

    GAMES.forEach((game, i) => {
      const col = i % COLS;
      const row = Math.floor(i / COLS);

      const tile = new THREE.Group();
      tile.position.set(
        -spanX / 2 + TILE / 2 + col * (TILE + GAP),
        spanY / 2 - TILE / 2 - row * (TILE + GAP),
        0,
      );

      const plate = new THREE.Mesh(plateGeo, ctx.res.mat(new THREE.MeshLambertMaterial({ color: game.accent })));
      plate.castShadow = true;
      tile.add(plate);

      // A cream well behind every icon.
      //
      // Not decoration. Icons are built from the same palette as the tiles, so
      // without it an icon can land on an accent of its own colour and vanish
      // completely — shape-sorter's red circle on a red tile, counting-zoo's
      // green plaque on a green tile. A neutral backing makes contrast a
      // property of the tile rather than something each icon has to negotiate.
      const well = new THREE.Mesh(
        wellGeo,
        ctx.res.mat(new THREE.MeshLambertMaterial({ color: PALETTE.cream })),
      );
      well.position.z = 0.19;
      tile.add(well);

      // The icon builder allocates its own geometry per tile; register it all
      // so nothing leaks when the home screen is torn down.
      const icon = game.icon();
      icon.position.z = 0.36;
      icon.scale.setScalar(TILE * 0.42);
      icon.userData.geometries?.forEach((g) => ctx.res.geo(g));
      icon.userData.materials?.forEach((m) => ctx.res.mat(m));
      tile.add(icon);

      tile.userData.game = game;
      tile.userData.icon = icon;
      tile.userData.baseY = tile.position.y;
      tile.userData.phase = i * 0.7;
      ctx.world.add(tile);
      tiles.push(tile);
    });

    let launching = null;
    let pressed = null;

    // Zero-latency feedback on contact — the tile depresses the instant a
    // finger lands, before anything is decided about the gesture.
    ctx.input.onPress((e) => {
      if (launching) return;
      const hit = ctx.picking.pick(e.x, e.y, tiles, 70);
      if (!hit) return;
      pressed = hit;
      hit.scale.setScalar(0.93);
      ctx.audio.play('poof');
    });

    // Commit on release, not on press. The home screen is the one place in the
    // arcade where a mistaken touch is expensive — it takes the child out of
    // whatever they wanted — so a finger that lands on a tile and slides off
    // must be able to change its mind.
    ctx.input.onTap((e) => {
      if (launching) return;
      if (pressed) {
        pressed.scale.setScalar(1);
      }
      const hit = ctx.picking.pick(e.x, e.y, tiles, 70);
      pressed = null;
      if (!hit) return;

      launching = hit;
      ctx.audio.play('chime', { step: 3 });
      ctx.particles.burst?.({ position: hit.position.clone(), count: 18, color: ctx.toy, speed: 4 });
      ctx.onLaunch?.(hit.userData.game.id);
    });

    ctx.input.onCancel(() => {
      if (pressed) pressed.scale.setScalar(1);
      pressed = null;
    });

    return {
      camera,
      tiles,
      resize() {
        // Ortho height is fixed; layout widens it. Nothing to do, but a
        // portrait iPad is narrow enough that the grid would overflow, so
        // shrink the world scale to fit instead of clipping tiles.
        const needed = spanX + 1.6;
        const visibleWidth = (camera.right - camera.left);
        const s = Math.min(1, visibleWidth / needed);
        ctx.world.scale.setScalar(s);
      },
      update(dt, t) {
        for (const tile of tiles) {
          // A gentle idle bob, offset per tile. Enough to say "this is alive
          // and you can touch it" without being a distraction.
          tile.position.y = tile.userData.baseY + Math.sin(t * 1.4 + tile.userData.phase) * 0.055;
          tile.userData.icon.rotation.y = Math.sin(t * 0.8 + tile.userData.phase) * 0.28;
          const target = tile === launching ? 1.14 : tile === pressed ? 0.93 : 1;
          const s = tile.scale.x;
          tile.scale.setScalar(s + (target - s) * Math.min(1, dt * 14));
        }
      },
    };
  },
};

export { COLS, ROWS };
