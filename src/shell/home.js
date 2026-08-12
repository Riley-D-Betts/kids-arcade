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
import { celebrate } from '../engine/juice.js';
import { gradientTexture } from '../art/environment.js';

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

    // A soft vertical gradient behind the grid. A flat clear colour is the one
    // thing that made this read as a debug screen rather than a shelf of toys,
    // and it costs a single unlit plane.
    const backdrop = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(140, 90)),
      ctx.res.mat(
        new THREE.MeshBasicMaterial({
          map: gradientTexture('home', [
            [0, '#7cc9ef'],
            [0.55, '#a8e0fb'],
            [1, '#e8f7ff'],
          ]),
          depthWrite: false,
        }),
      ),
    );
    backdrop.position.z = -20;
    backdrop.renderOrder = -100;
    ctx.world.add(backdrop);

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
      // Negative, so each tile waits its turn. The grid assembles itself in
      // front of the child rather than simply being there when they look.
      tile.userData.intro = -i * 0.05;
      tile.scale.setScalar(0.001);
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
      // Applied immediately rather than waiting for the next frame's ease. The
      // tile must move under the finger on contact, not 16ms later.
      hit.scale.setScalar(0.9);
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
      celebrate(ctx, hit.position.clone(), {
        colors: [hit.userData.game.accent, ctx.palette.white, ctx.palette.yellow],
        scale: 0.6,
        shake: 0.12,
      });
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
          const d = tile.userData;

          // Staggered arrival with an overshoot. Runs once, then never again.
          if (d.intro < 1) {
            d.intro = Math.min(1, d.intro + dt * 2.6);
            const k = Math.max(0, d.intro);
            const overshoot = 1 + 0.55 * (1 - k) * Math.sin(k * Math.PI * 1.5);
            tile.scale.setScalar(Math.max(0.001, k * overshoot));
            tile.position.y = d.baseY;
            continue;
          }

          // A gentle idle bob, offset per tile. Enough to say "this is alive
          // and you can touch it" without being a distraction.
          tile.position.y = d.baseY + Math.sin(t * 1.4 + d.phase) * 0.055;
          d.icon.rotation.y = Math.sin(t * 0.8 + d.phase) * 0.28;
          const target = tile === launching ? 1.14 : tile === pressed ? 0.9 : 1;
          const cur = tile.scale.x;
          tile.scale.setScalar(cur + (target - cur) * Math.min(1, dt * 14));
        }
      },
    };
  },
};

export { COLS, ROWS };
