// Shape Sorter.
//
// A box with holes in its face and loose shapes on the table. Drag a shape in,
// or tap the shape and then tap a hole — both are first-class. At the guided
// level, tapping a shape at all sends it home.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { buildEnvironment, scatterProps } from '../../art/environment.js';
import { roundedBox, capsule } from '../../art/shapes.js';
import { pop, nudgeShake, celebrate, missPuff, setSquash } from '../../engine/juice.js';
import { knobsFor, buildRound, holeAt, hintStage, HOLE_SCALE, isGuidedLevel } from './logic.js';

export const MARKER = 'game-chunk-shape-sorter';

const SHAPE_COLORS = { circle: 0xff4d4d, square: 0x3b8cff, triangle: 0xffd400 };
const SHAPE_KINDS = Object.keys(SHAPE_COLORS);
const SHAPE_R = 0.62;

// The box, nominally. Its real skin is measured at build time rather than
// derived from these — see BOX_SKIN below.
const BOX_W = 6.4;
const BOX_H = 2.6;
const BOX_D = 3;
const TRIM_R = 0.12; // rail thickness

// The halo sits OUTSIDE the colour-cue ring (outer radius 0.86) and clears the
// lid above and the corner posts to either side even at the top of its pulse.
const HALO_R = 0.9;
const HALO_TUBE = 0.055;
const HALO_Z = 0.14; // proud of the face, so it reads as light over the box

const TRAIL_BEADS = 9;

/**
 * Where the loose shapes land, as if tipped out of the box.
 *
 * Fixed slots rather than free random placement: three flat shapes have to
 * stay more than a fingertip apart on screen, and a scatter that is merely
 * "probably fine" will eventually stack two of them under the same thumb. Each
 * slot is jittered a little so two rounds never look identical.
 */
const SCATTER = {
  1: [[0.1, 3.0]],
  2: [
    [-2.35, 2.6],
    [2.2, 3.35],
  ],
  3: [
    [-2.95, 2.55],
    [0.15, 3.6],
    [2.9, 2.5],
  ],
};

/** Blend two hex colours, so derived tones stay tied to the palette. */
function mix(a, b, amount) {
  return new THREE.Color(a).lerp(new THREE.Color(b), amount).getHex();
}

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

function scatterSlot(i, count, rng) {
  const table = SCATTER[count];
  if (table) {
    const [x, z] = table[i];
    return { x: x + rng.range(-0.16, 0.16), z: z + rng.range(-0.14, 0.14) };
  }
  // Not reachable at the shipped levels, but a wider round must still lay out
  // without piling shapes on top of each other.
  const span = Math.min(6.2, (count - 1) * 2.2);
  const u = count > 1 ? i / (count - 1) : 0.5;
  return { x: -span / 2 + u * span, z: 2.5 + (i % 2) * 0.9 };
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

    const _env = buildEnvironment(ctx, 'playroom');
    const seg = ctx.quality.seg;

    let knobs = knobsFor(ctx.diff.level);
    let round = null;
    let shapes = [];
    let sinking = [];
    let holes = [];
    let selected = null;
    let dragging = null;
    let stuckS = 0;
    let celebrating = false;
    let boxPop = null;

    // --- geometry and material caches -------------------------------------
    //
    // Built once for the whole game rather than once per round. Rounds restart
    // dozens of times in a sitting, and a fresh geometry per hole per round is
    // a slow leak that only shows up after ten minutes of play.
    const shapeGeos = {};
    const mouthGeos = {};
    const ringMats = {};
    const haloMats = {};
    for (const kind of SHAPE_KINDS) {
      shapeGeos[kind] = ctx.res.geo(shapeGeometry(kind, SHAPE_R, seg));
      mouthGeos[kind] = ctx.res.geo(shapeGeometry(kind, SHAPE_R * HOLE_SCALE, seg));
      // Shared with the loose shapes of the same colour, so the ring and its
      // shape are unmistakably the same thing.
      ringMats[kind] = ctx.shared.toyMaterial({ color: SHAPE_COLORS[kind] });
      // Washed toward white so the halo reads as light rather than as another
      // painted ring. Opacity is animated, so this cannot be a shared material.
      haloMats[kind] = ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: mix(SHAPE_COLORS[kind], ctx.palette.white, 0.42),
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }),
      );
    }
    const ringGeo = ctx.res.geo(new THREE.TorusGeometry(SHAPE_R * 1.24, 0.09, 8, seg(20)));
    const haloGeo = ctx.res.geo(new THREE.TorusGeometry(HALO_R, HALO_TUBE, 8, seg(26)));
    const mouthMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: 0x14343a }));

    // --- the box ----------------------------------------------------------
    //
    // A painted wooden toy rather than a coloured slab: a lid in a warmer tone,
    // rounded rails along the edges the camera actually sees, corner balls
    // where the rails meet, and a post down each vertical corner. All of it is
    // trim around the front face — the face itself stays plain, because the
    // holes are the only thing on this object a child has to read.
    const box = new THREE.Group();
    box.position.set(0, 1.3, -2.2);

    const shellGeo = ctx.res.geo(roundedBox(BOX_W, BOX_H, BOX_D, 0.3));
    // MEASURE the shell, never assume it. ExtrudeGeometry flares its bevel
    // OUTWARD and starts the extrusion at zero, so the real skin is 0.15 wider
    // and taller than the numbers above and is not centred on Z. Trim placed
    // from the nominal size ends up buried inside the box, invisible.
    shellGeo.computeBoundingBox();
    const SKIN = shellGeo.boundingBox;
    const FACE_Z = SKIN.max.z; // the front face, where the holes are
    const MID_Z = (SKIN.min.z + SKIN.max.z) / 2;

    const shell = new THREE.Mesh(
      shellGeo,
      ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.teal })),
    );
    shell.castShadow = true;
    box.add(shell);

    const woodMat = ctx.res.mat(
      new THREE.MeshLambertMaterial({ color: mix(ctx.palette.brown, ctx.palette.cream, 0.42) }),
    );
    const knobMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.cream }));
    const lidMat = ctx.res.mat(
      new THREE.MeshLambertMaterial({ color: mix(ctx.palette.teal, ctx.palette.cream, 0.3) }),
    );

    // The lid straddles the top edge, inset a little so the shell's own colour
    // still shows all the way round it.
    const lidGeo = ctx.res.geo(roundedBox(BOX_W - 0.3, 0.3, BOX_D - 0.25, 0.12));
    lidGeo.computeBoundingBox();
    const lid = new THREE.Mesh(lidGeo, lidMat);
    lid.position.set(0, SKIN.max.y, MID_Z - (lidGeo.boundingBox.min.z + lidGeo.boundingBox.max.z) / 2);
    lid.castShadow = true;
    box.add(lid);

    // The trim runs around the four vertical corner lines, just proud of the
    // skin so every piece actually reads against the shell behind it.
    const trimX = SKIN.max.x + 0.03;
    const trimZ = [SKIN.min.z + 0.09, SKIN.max.z - 0.09];
    const railY = SKIN.max.y + 0.13;
    const postTop = railY - 0.16;
    const railZLength = trimZ[1] - trimZ[0];

    const railXGeo = ctx.res.geo(capsule(TRIM_R, trimX * 2 - TRIM_R * 2, seg(8)));
    const railZGeo = ctx.res.geo(capsule(TRIM_R, railZLength - TRIM_R * 2, seg(8)));
    const postGeo = ctx.res.geo(capsule(TRIM_R, postTop - SKIN.min.y - TRIM_R * 2, seg(8)));
    const ballGeo = ctx.res.geo(new THREE.SphereGeometry(0.2, seg(12), seg(8)));

    for (const z of trimZ) {
      const rail = new THREE.Mesh(railXGeo, woodMat);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, railY, z);
      box.add(rail);
    }
    for (const x of [-trimX, trimX]) {
      const rail = new THREE.Mesh(railZGeo, woodMat);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(x, railY, MID_Z);
      box.add(rail);

      for (const z of trimZ) {
        const ball = new THREE.Mesh(ballGeo, knobMat);
        ball.position.set(x, railY, z);
        box.add(ball);

        const post = new THREE.Mesh(postGeo, woodMat);
        post.position.set(x, (postTop + SKIN.min.y) / 2, z);
        box.add(post);
      }
    }

    ctx.world.add(box);

    // --- the magnet trail -------------------------------------------------
    //
    // Beads on an arc from the shape a child is holding to the hole it belongs
    // in. The glow says WHICH hole; this says HOW to get there. Built once and
    // parked invisible — it appears and disappears many times a round.
    const trail = new THREE.Group();
    trail.visible = false;
    const beadGeo = ctx.res.geo(new THREE.SphereGeometry(0.12, seg(8), seg(6)));
    const beadMat = ctx.res.mat(
      new THREE.MeshBasicMaterial({
        color: ctx.palette.white,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    for (let i = 0; i < TRAIL_BEADS; i++) trail.add(new THREE.Mesh(beadGeo, beadMat));
    ctx.world.add(trail);

    // --- set dressing -----------------------------------------------------
    //
    // Toy blocks in a ring well outside the mat, so they frame the play area
    // from the far corners and can never sit between a child and a shape.
    if (ctx.quality.decor) {
      const blockGeo = ctx.res.geo(roundedBox(1.1, 0.8, 1.1, 0.14));
      const capGeo = ctx.res.geo(roundedBox(0.7, 0.55, 0.7, 0.12));
      scatterProps(ctx, {
        count: 16,
        inner: 19,
        outer: 25,
        y: -0.02,
        build: () => {
          const g = new THREE.Group();
          const base = new THREE.Mesh(blockGeo, ctx.shared.toyMaterial({ color: ctx.rng.pick(ctx.toy) }));
          // Half the block's real height, so it rests on the ground rather
          // than hovering or sinking. Its skin is fatter than its nominal size.
          base.position.y = 0.47;
          base.rotation.y = ctx.rng.range(-0.4, 0.4);
          g.add(base);
          if (ctx.rng.chance(0.55)) {
            const top = new THREE.Mesh(capGeo, ctx.shared.toyMaterial({ color: ctx.rng.pick(ctx.toy) }));
            top.position.set(ctx.rng.range(-0.2, 0.2), 1.22, ctx.rng.range(-0.2, 0.2));
            top.rotation.y = ctx.rng.range(-0.5, 0.5);
            g.add(top);
          }
          return g;
        },
      });
    }

    function clear() {
      for (const s of shapes) ctx.world.remove(s);
      shapes = [];
      // A shape still travelling into a hole when the round resets: drop it,
      // and its tween will find itself orphaned and do nothing.
      for (const s of sinking) ctx.world.remove(s);
      sinking = [];
      for (const h of holes) box.remove(h);
      holes = [];
      selected = null;
      dragging = null;
      stuckS = 0;
      celebrating = false;
      trail.visible = false;
    }

    function makeHole(kind, x) {
      const group = new THREE.Group();
      group.position.set(x, 0.1, FACE_Z + 0.02);

      // The opening is the solid's own outline, scaled up — so a shape can
      // never geometrically fail to fit and the only question is which hole.
      const mouth = new THREE.Mesh(mouthGeos[kind], mouthMat);
      mouth.rotation.x = Math.PI / 2;
      mouth.scale.y = 0.28;
      group.add(mouth);

      // A colour-matched ring, so at low levels colour alone solves it.
      if (knobs.colorCue) {
        const ring = new THREE.Mesh(ringGeo, ringMats[kind]);
        group.add(ring);
        group.userData.ring = ring;
      }

      // The hint halo. Sits proud of the face so it never z-fights the ring,
      // and stays invisible until a hint is actually running.
      const halo = new THREE.Mesh(haloGeo, haloMats[kind]);
      halo.position.z = HALO_Z;
      halo.visible = false;
      group.add(halo);

      group.userData.kind = kind;
      group.userData.glow = 0;
      group.userData.mouth = mouth;
      group.userData.halo = halo;
      return group;
    }

    function makeShape(kind, x, z, spin) {
      const mesh = new THREE.Mesh(shapeGeos[kind], ctx.shared.toyMaterial({ color: SHAPE_COLORS[kind] }));
      mesh.position.set(x, 0.2, z);
      mesh.rotation.y = spin;
      mesh.castShadow = true;
      mesh.userData = { kind, home: mesh.position.clone(), spin, lift: 0, popHandle: null };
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

      round.loose.forEach((kind, i) => {
        const slot = scatterSlot(i, round.loose.length, ctx.rng);
        const s = makeShape(kind, slot.x, slot.z, ctx.rng.range(-0.55, 0.55));
        ctx.world.add(s);
        shapes.push(s);
      });
    }

    function screenOf(object) {
      return ctx.picking.toScreen(object.getWorldPosition(new THREE.Vector3()));
    }

    /** The whole toy takes the hit, not just the shape that went in. */
    function wiggleBox() {
      // A cancelled pop never restores its own scale, so put the box back on
      // level before the next one starts from rest.
      if (boxPop) boxPop.cancelled = true;
      box.scale.setScalar(1);
      boxPop = pop(ctx, box, { amount: 0.11, ms: 340 });
      // Zeroed first: a second placement while this is still ringing would
      // otherwise capture a tilted rest pose and never come back to level.
      box.rotation.z = 0;
      nudgeShake(ctx, box, { amount: 0.035, ms: 420 });
    }

    function roundCleared() {
      if (celebrating) return;
      celebrating = true;
      ctx.audio.play('cheer');
      // Just clear of the corner balls, so the confetti erupts out of the toy
      // rather than starting inside it.
      celebrate(ctx, box.position.clone().setY(box.position.y + SKIN.max.y + 0.4), {
        colors: ctx.toy,
        scale: 1.15,
      });
      ctx.timers.after(1100, () => {
        ctx.diff.commit();
        newRound();
      });
    }

    /**
     * The shape turns to face its hole, is pressed flat enough to pass through
     * it, and is swallowed by the box's own front wall. Ending the placement
     * with a squash rather than a deletion is what makes the hole read as a
     * hole rather than as a place where toys vanish.
     */
    function sinkIntoHole(shape, at) {
      sinking.push(shape);
      const from = shape.position.clone();
      const spin = shape.rotation.y;
      const kind = shape.userData.kind;
      const inside = at.clone().setZ(at.z - 0.8);

      // A pickup pop still ringing would fight the squash below, and a
      // cancelled pop never restores its own scale.
      if (shape.userData.popHandle) shape.userData.popHandle.cancelled = true;
      shape.userData.popHandle = null;
      shape.scale.setScalar(1);

      ctx.tween.to({
        from: 0,
        to: 1,
        ms: 300,
        ease: 'inOutCubic',
        onUpdate: (u) => {
          // Beat one: travel to the mouth, turning upright as it goes. A
          // quarter turn about X puts the prism's thin axis along Z, which is
          // the axis the opening is thin in — so it genuinely lines up.
          const travel = Math.min(1, u / 0.62);
          shape.position.lerpVectors(from, at, travel);
          shape.position.y += Math.sin(travel * Math.PI) * 0.55;
          shape.rotation.x = (Math.PI / 2) * travel;
          shape.rotation.y = spin * (1 - travel);

          // Beat two: pushed through. Local Y now points along world Z, so a
          // volume-preserving squash compresses it in exactly the direction it
          // has to give in.
          if (u > 0.62) {
            const push = (u - 0.62) / 0.38;
            shape.position.lerpVectors(at, inside, push);
            setSquash(shape, 0.34 * push, 1 - push * 0.12);
          }
        },
        onDone: () => {
          const i = sinking.indexOf(shape);
          if (i < 0) return; // the round reset under us
          sinking.splice(i, 1);
          ctx.world.remove(shape);

          ctx.audio.play('thud');
          ctx.particles.sparks({
            position: at,
            count: 14,
            color: [SHAPE_COLORS[kind], ctx.palette.white],
            speed: 3,
            size: 0.1,
            life: 0.5,
          });
          ctx.cam.shake(0.14, 110, performance.now());
          wiggleBox();

          if (shapes.length === 0) roundCleared();
        },
      });
    }

    function place(shape, hole) {
      // A shape can be handed here twice in one frame — a drop and a drift on
      // the same tick — and the second one must be a no-op.
      if (!shapes.includes(shape)) return;
      const correct = hole.userData.kind === shape.userData.kind;

      if (!correct) {
        // A soft bounce back and settle. No head-shake, no buzzer, no penalty
        // — a head-shake is a "you were wrong" signal a toddler reads instantly
        // and then avoids producing by not tapping at all.
        ctx.audio.play('nudge');
        shape.position.copy(shape.userData.home);
        shape.rotation.set(0, shape.userData.spin, 0);
        nudgeShake(ctx, shape, { amount: 0.14, ms: 420 });
        hole.rotation.z = 0;
        nudgeShake(ctx, hole, { amount: 0.05, ms: 380 });

        // The correction itself is additive: the RIGHT hole lights up for a
        // moment. Nothing is dimmed, hidden or taken away.
        const rightHole = holes.find((h) => h.userData.kind === shape.userData.kind);
        if (rightHole) rightHole.userData.glow = Math.max(rightHole.userData.glow, 0.85);

        selected = null;
        return;
      }

      // Sound lands first, on contact with the hole, so the "yes" is immediate
      // and the thunk arrives with the shape a moment later.
      ctx.audio.play('chime', { step: Math.min(shapes.length, 7) });

      const at = hole.getWorldPosition(new THREE.Vector3());
      shapes.splice(shapes.indexOf(shape), 1);
      selected = null;
      stuckS = 0;
      sinkIntoHole(shape, at);
      ctx.diff.success();
    }

    function holeScreens() {
      return holes.map((h) => {
        const s = screenOf(h);
        return { shape: h.userData.kind, x: s.x, y: s.y, ref: h };
      });
    }

    /**
     * A touch that hit neither a shape nor a hole. It still has to produce
     * something: a child who taps and gets nothing back stops tapping.
     */
    function acknowledge(e) {
      ctx.audio.play('poof');
      const p = ctx.picking.planeY(e.x, e.y, 0.25);
      if (p) missPuff(ctx, p);
    }

    ctx.input.onPress((e) => {
      const hit = ctx.picking.pick(e.x, e.y, shapes, 80);
      if (hit) {
        dragging = hit;
        selected = hit;
        hit.userData.lift = 1;
        ctx.audio.play('poof');
        if (hit.userData.popHandle) hit.userData.popHandle.cancelled = true;
        hit.userData.popHandle = pop(ctx, hit, { amount: 0.34, ms: 260 });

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
        else acknowledge(e);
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
      // A tap that neither picked up nor placed still gets acknowledged. With
      // a shape already selected the press handler has done this, so only the
      // empty-handed case is left here.
      if (!selected) acknowledge(e);
    });

    newRound();

    const _from = new THREE.Vector3();
    const _to = new THREE.Vector3();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);
        stuckS += dt;

        const stage = hintStage(stuckS, knobs.hintDelayS);
        const wanted = selected ?? shapes[0];
        // One shared breath, so every hint on screen pulses together rather
        // than beating against itself.
        const breathe = 0.5 + 0.5 * Math.sin(t * 4.4);

        for (const hole of holes) {
          const isTarget = wanted && hole.userData.kind === wanted.userData.kind;
          const want = isTarget && stage !== 'none' ? 1 : 0;
          hole.userData.glow += (want - hole.userData.glow) * Math.min(1, dt * 5);
          const glow = hole.userData.glow;

          const halo = hole.userData.halo;
          halo.visible = glow > 0.02;
          if (halo.visible) {
            halo.material.opacity = glow * (0.3 + 0.45 * breathe);
            halo.scale.setScalar(1 + glow * (0.04 + 0.08 * breathe));
          }

          // The opening itself breathes a little, in the plane of the face
          // only — growing it toward the camera would move the target a child
          // is aiming at.
          const open = 1 + glow * 0.05 * breathe;
          hole.userData.mouth.scale.set(open, 0.28, open);

          if (hole.userData.ring) hole.userData.ring.rotation.z += dt * glow * 1.6;
        }

        // The magnet and drift stages draw the path as well as the target.
        const guided = stage === 'magnet' || stage === 'drift' ? wanted : null;
        const guideHole = guided && holes.find((h) => h.userData.kind === guided.userData.kind);
        trail.visible = Boolean(guideHole);
        if (guideHole) {
          guided.getWorldPosition(_from);
          guideHole.getWorldPosition(_to);
          trail.children.forEach((bead, i) => {
            const u = (i + 1) / (TRAIL_BEADS + 1);
            bead.position.lerpVectors(_from, _to, u);
            // Lifted in the middle, so it reads as a path through the air
            // rather than a line painted on the mat.
            bead.position.y += Math.sin(u * Math.PI) * 1.1;
            // A swell travelling from the shape toward the hole. The direction
            // of travel is the entire message.
            const flow = 0.5 + 0.5 * Math.sin(u * 5.5 - t * 5);
            bead.scale.setScalar(0.45 + 0.75 * flow);
          });
        }

        for (const s of shapes) {
          const d = s.userData;
          d.lift = Math.max(0, d.lift - dt * 2);
          if (s !== dragging) {
            s.position.y = d.home.y + d.lift * 0.35 + (s === selected ? 0.18 : 0);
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
