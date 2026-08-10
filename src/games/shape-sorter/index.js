// Shape Sorter.
//
// A box with holes in its face and loose shapes on the table. Drag a shape in,
// or tap the shape and then tap a hole — both are first-class. At the guided
// level, tapping a shape at all sends it home.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { roundedBox } from '../../art/shapes.js';
import { knobsFor, buildRound, holeAt, hintStage, HOLE_SCALE, isGuidedLevel } from './logic.js';

export const MARKER = 'game-chunk-shape-sorter';

const SHAPE_COLORS = { circle: 0xff4d4d, square: 0x3b8cff, triangle: 0xffd400 };
const SHAPE_R = 0.62;

/** Flat prisms, so a shape reads the same from the table and in the hole. */
function shapeGeometry(kind, radius, seg) {
  switch (kind) {
    case 'circle':
      return new THREE.CylinderGeometry(radius, radius, 0.34, seg(22));
    case 'square':
      return new THREE.BoxGeometry(radius * 1.6, 0.34, radius * 1.6);
    default:
      return new THREE.CylinderGeometry(radius, radius, 0.34, 3);
  }
}

export default {
  id: 'shape-sorter',
  camera: 'table',
  night: false,
  difficulty: { levels: 4 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.22 });
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 7.6, 10.5);
    camera.lookAt(0, 0.4, 0);

    const ground = new THREE.Mesh(
      ctx.res.geo(new THREE.CircleGeometry(40, 40)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.grass })),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ctx.world.add(ground);

    let knobs = knobsFor(ctx.diff.level);
    let round = null;
    let shapes = [];
    let holes = [];
    let selected = null;
    let dragging = null;
    let stuckS = 0;

    // The box.
    const box = new THREE.Group();
    box.position.set(0, 1.3, -2.2);
    const shell = new THREE.Mesh(
      ctx.res.geo(roundedBox(6.4, 2.6, 3, 0.3)),
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.teal })),
    );
    shell.castShadow = true;
    box.add(shell);
    ctx.world.add(box);

    function clear() {
      for (const s of shapes) ctx.world.remove(s);
      shapes = [];
      for (const h of holes) box.remove(h);
      holes = [];
      selected = null;
      dragging = null;
      stuckS = 0;
    }

    function makeHole(kind, x) {
      const group = new THREE.Group();
      group.position.set(x, 0.1, 1.52);

      // The opening is the solid's own outline, scaled up — so a shape can
      // never geometrically fail to fit and the only question is which hole.
      const mouth = new THREE.Mesh(
        ctx.res.geo(shapeGeometry(kind, SHAPE_R * HOLE_SCALE, ctx.quality.seg)),
        ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0x14343a })),
      );
      mouth.rotation.x = Math.PI / 2;
      mouth.scale.y = 0.28;
      group.add(mouth);

      // A colour-matched ring, so at low levels colour alone solves it.
      if (knobs.colorCue) {
        const ring = new THREE.Mesh(
          ctx.res.geo(new THREE.TorusGeometry(SHAPE_R * 1.24, 0.09, 8, ctx.quality.seg(20))),
          ctx.res.mat(new THREE.MeshLambertMaterial({ color: SHAPE_COLORS[kind] })),
        );
        group.add(ring);
        group.userData.ring = ring;
      }

      group.userData.kind = kind;
      group.userData.glow = 0;
      return group;
    }

    function makeShape(kind, x) {
      const mesh = new THREE.Mesh(
        ctx.res.geo(shapeGeometry(kind, SHAPE_R, ctx.quality.seg)),
        ctx.shared.toyMaterial({ color: SHAPE_COLORS[kind] }),
      );
      mesh.position.set(x, 0.2, 3);
      mesh.castShadow = true;
      mesh.userData = { kind, home: mesh.position.clone(), lift: 0, wobble: 0 };
      return mesh;
    }

    function newRound() {
      clear();
      knobs = knobsFor(ctx.diff.level);
      round = buildRound(ctx.diff.level, ctx.rng);

      const hSpan = (round.holes.length - 1) * 2.0;
      round.holes.forEach((kind, i) => {
        const h = makeHole(kind, -hSpan / 2 + i * 2.0);
        box.add(h);
        holes.push(h);
      });

      const sSpan = (round.loose.length - 1) * 2.2;
      round.loose.forEach((kind, i) => {
        const s = makeShape(kind, -sSpan / 2 + i * 2.2);
        ctx.world.add(s);
        shapes.push(s);
      });
    }

    function screenOf(object) {
      return ctx.picking.toScreen(object.getWorldPosition(new THREE.Vector3()));
    }

    function place(shape, hole) {
      const correct = hole.userData.kind === shape.userData.kind;

      if (!correct) {
        // A soft bounce back and settle. No head-shake, no buzzer, no penalty
        // — a head-shake is a "you were wrong" signal a toddler reads instantly
        // and then avoids producing by not tapping at all.
        ctx.audio.play('nudge');
        shape.userData.wobble = 1;
        shape.position.copy(shape.userData.home);
        selected = null;
        return;
      }

      ctx.audio.play('thud');
      ctx.audio.play('chime', { step: Math.min(shapes.length, 7) });
      const at = hole.getWorldPosition(new THREE.Vector3());
      ctx.particles.sparks({
        position: at,
        count: 14,
        color: [SHAPE_COLORS[shape.userData.kind], ctx.palette.white],
        speed: 3,
        size: 0.1,
        life: 0.5,
      });
      ctx.cam.shake(0.14, 110, performance.now());

      ctx.world.remove(shape);
      shapes.splice(shapes.indexOf(shape), 1);
      selected = null;
      stuckS = 0;
      ctx.diff.success();

      if (shapes.length === 0) {
        ctx.audio.play('cheer');
        ctx.particles.burst({
          position: box.position.clone().setY(2.6),
          count: 32,
          color: ctx.toy,
          speed: 5.5,
          size: 0.19,
        });
        ctx.timers.after(1100, () => {
          ctx.diff.commit();
          newRound();
        });
      }
    }

    function holeScreens() {
      return holes.map((h) => {
        const s = screenOf(h);
        return { shape: h.userData.kind, x: s.x, y: s.y, ref: h };
      });
    }

    ctx.input.onPress((e) => {
      const hit = ctx.picking.pick(e.x, e.y, shapes, 80);
      if (hit) {
        dragging = hit;
        selected = hit;
        hit.userData.lift = 1;
        ctx.audio.play('poof');

        // Guided level: one hole, so picking a shape up at all sends it home.
        // This is the version of the game a two-year-old can complete.
        if (isGuidedLevel(ctx.diff.level) && holes.length === 1) {
          dragging = null;
          ctx.timers.after(180, () => {
            if (shapes.includes(hit)) place(hit, holes[0]);
          });
        }
        return;
      }

      // Second tap of a two-tap placement.
      if (selected) {
        const magnet = hintStage(stuckS, knobs.hintDelayS) === 'magnet';
        const hole = holeAt({ x: e.x, y: e.y }, holeScreens(), knobs.snapPx, magnet);
        if (hole) place(selected, hole.ref);
      }
    });

    ctx.input.onDrag((e) => {
      if (!dragging) return;
      // Dragged shapes ride ABOVE the finger, same convention as the net: the
      // hand covers whatever it is holding.
      const p = ctx.picking.planeY(e.x, e.y, 0.2);
      if (p) dragging.position.set(p.x, 0.75, p.z - 0.9);
    });

    ctx.input.onDragEnd((e) => {
      if (!dragging) return;
      const shape = dragging;
      dragging = null;
      const magnet = hintStage(stuckS, knobs.hintDelayS) === 'magnet';
      const hole = holeAt({ x: e.x, y: e.y }, holeScreens(), knobs.snapPx, magnet);
      if (hole) place(shape, hole.ref);
      else shape.position.copy(shape.userData.home);
    });

    ctx.input.onTap((e) => {
      // A tap that neither picked up nor placed still gets acknowledged.
      if (!selected) ctx.audio.play('poof');
    });

    newRound();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);
        stuckS += dt;

        const stage = hintStage(stuckS, knobs.hintDelayS);
        const wanted = selected ?? shapes[0];

        for (const hole of holes) {
          const isTarget = wanted && hole.userData.kind === wanted.userData.kind;
          const want = isTarget && stage !== 'none' ? 1 : 0;
          hole.userData.glow += (want - hole.userData.glow) * Math.min(1, dt * 5);
          const pulse = 1 + hole.userData.glow * (0.1 + Math.sin(t * 5) * 0.06);
          hole.scale.setScalar(pulse);
          if (hole.userData.ring) {
            hole.userData.ring.rotation.z += dt * hole.userData.glow * 1.6;
          }
        }

        for (const s of shapes) {
          const d = s.userData;
          d.lift = Math.max(0, d.lift - dt * 2);
          if (s !== dragging) {
            s.position.y = d.home.y + d.lift * 0.35 + (s === selected ? 0.18 : 0);
          }
          if (d.wobble > 0) {
            d.wobble = Math.max(0, d.wobble - dt * 2.6);
            s.rotation.z = Math.sin(t * 30) * 0.12 * d.wobble;
          } else {
            s.rotation.z = 0;
          }

          // Last resort: the shape walks itself home. The round always ends in
          // success; there is no state a child can be stuck in.
          if (stage === 'drift' && s === wanted && !dragging) {
            const hole = holes.find((h) => h.userData.kind === d.kind);
            if (hole) {
              const at = hole.getWorldPosition(new THREE.Vector3());
              s.position.lerp(at, Math.min(1, dt * 0.8));
              if (s.position.distanceTo(at) < 0.5) place(s, hole);
            }
          }
        }
      },
    };
  },
};
