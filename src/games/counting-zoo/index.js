// Counting Zoo.
//
// Animals wander in a fenced paddock; plaques below show numerals. Level 0
// shows one plaque — the right one — so every tap is correct, and the game a
// two-year-old actually plays is the count-along: tap each animal, it hops, a
// star flies out of it onto the tally rail, and the next note of the scale
// sounds.
//
// A wrong tap never subtracts. The correct plaque grows and sparkles, the
// others quietly shrink, and the round always ends correct.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { buildEnvironment } from '../../art/environment.js';
import { roundedBox } from '../../art/shapes.js';
import { makeDigit, PIPS } from '../../art/digits.js';
import { makeAnimal, SPECIES } from '../../art/animals.js';
import { hop, pop, celebrate, missPuff } from '../../engine/juice.js';
import { buildRound, animalLayout, createCountAlong, isGivenLevel, MAX_COUNT } from './logic.js';

export const MARKER = 'game-chunk-counting-zoo';

const PLAQUE = 1.9;
// The plaque's pivot stays at its visual centre. The forgiving pick falls back
// to an object's screen position, so moving the pivot down to the plaque's foot
// would silently move the target a child is aiming at.
const PLAQUE_Y = 0.95;
const PLAQUE_Z = 3.4;
// Leaning back tips the face up toward a camera that looks down at the table.
// A vertical plaque is a thin edge from up here.
const PLAQUE_TILT = -0.4;
// The plaque face's normal, in the untilted frame the plaque sits in. Used to
// press the plaque straight into itself rather than along the world axes.
const FACE_Y = -Math.sin(PLAQUE_TILT);
const FACE_Z = Math.cos(PLAQUE_TILT);

const ANIMAL_SCALE = 1.15;
// How far an animal may drift from its spawn point, and how much clear space
// two animals must keep between them. A pair that touches is a pair a child
// counts as one, so the drift is capped by the gap the layout actually gave
// them rather than by a number that looks nice on one arrangement.
const WANDER_MAX = 0.2;
const BODY_CLEARANCE = 1.55;

// The tally rail: far enough left and far enough back that even an animal at
// the extreme edge of a scatter cannot cover a socket, and still well inside
// the frame on a 4:3 iPad in landscape.
const TALLY = { x: -6, z: -5.9, boardY: 1.55, tilt: -0.45, spacing: 0.62 };

export default {
  id: 'counting-zoo',
  camera: 'table',
  night: false,
  difficulty: { levels: 5 },

  create(ctx) {
    applyStandardRig(ctx.scene, ctx.quality, ctx.res, { fill: 0.24 });
    const camera = createCamera('table', ctx.layout);
    camera.position.set(0, 7.4, 11.5);
    camera.lookAt(0, 0.8, -0.6);

    const env = buildEnvironment(ctx, 'paddock');

    const plaqueGeo = ctx.res.geo(roundedBox(PLAQUE, PLAQUE, 0.3, 0.28));
    const digitMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.white }));
    const pipGeo = ctx.res.geo(new THREE.SphereGeometry(0.12, 10, 8));

    // One post shape serves the fence and the tally rail's legs.
    const postGeo = ctx.res.geo(new THREE.CylinderGeometry(0.15, 0.18, 1, ctx.quality.seg(8)));
    const woodMat = ctx.shared.toyMaterial({ color: ctx.palette.brown });

    // A soft ellipse under each plaque. Shadow mapping is off entirely on the
    // LOW tier and soft-edged everywhere else, and neither gives the tight dark
    // core that makes an object look like it is RESTING on the ground.
    const shadeGeo = ctx.res.geo(new THREE.PlaneGeometry(2.4, 1.7));
    const shadeMat = ctx.res.mat(
      new THREE.MeshBasicMaterial({
        // An app-lifetime texture: it must NOT be registered with the pool, or
        // the next game to ask for it gets a disposed one.
        map: ctx.shared.blobShadow(),
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );

    // --- fence -------------------------------------------------------------
    //
    // Posts and rails standing just inside the dirt's rim, with the whole front
    // arc left open. It reads as a paddock and gives the composition an edge,
    // and because it sits eight units behind the animals and outside the
    // plaques entirely it can never cover something a child has to see or
    // touch. Decor only: the LOW tier drops it.
    if (ctx.quality.decor) {
      const radius = (env.preset?.mat?.radius ?? 12) - 0.4;
      const centreZ = env.preset?.mat?.z ?? 0;
      const POSTS = 20;
      // Half-width of the opening facing the camera, in radians.
      const OPENING = 0.95;

      const railGeo = ctx.res.geo(new THREE.BoxGeometry(1, 0.14, 0.14));
      const fence = new THREE.Group();

      const at = (i) => {
        const a = ((i % POSTS) / POSTS) * Math.PI * 2;
        return { a, x: Math.cos(a) * radius, z: Math.sin(a) * radius + centreZ };
      };
      // +z is toward the camera. atan2 of the difference is the wrapped angular
      // distance, which saves worrying about where the loop crosses zero.
      const inOpening = (a) => {
        const d = a - Math.PI / 2;
        return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < OPENING;
      };

      for (let i = 0; i < POSTS; i++) {
        const p = at(i);
        if (inOpening(p.a)) continue;

        const post = new THREE.Mesh(postGeo, woodMat);
        post.position.set(p.x, 0.7, p.z);
        post.scale.y = 1.4;
        fence.add(post);

        const q = at(i + 1);
        if (inOpening(q.a)) continue;

        const dx = q.x - p.x;
        const dz = q.z - p.z;
        for (const y of [0.55, 1.05]) {
          const rail = new THREE.Mesh(railGeo, woodMat);
          rail.position.set(p.x + dx / 2, y, p.z + dz / 2);
          rail.scale.x = Math.hypot(dx, dz);
          // Yaw only, so there is no Euler order to get wrong: a box's local +x
          // swings to (cos, 0, -sin) under rotation.y.
          rail.rotation.y = Math.atan2(-dz, dx);
          fence.add(rail);
        }
      }

      ctx.world.add(fence);
    }

    // --- tally rail --------------------------------------------------------
    //
    // Where counted animals land. A star leaving the animal and docking here is
    // what makes "one more" visible rather than merely audible — the chime says
    // it, and this shows how many of them there have been.
    const tally = new THREE.Group();
    tally.position.set(TALLY.x, 0, TALLY.z);

    const board = new THREE.Mesh(
      ctx.res.geo(roundedBox(3.3, 0.95, 0.2, 0.12)),
      ctx.shared.toyMaterial({ color: ctx.palette.cream }),
    );
    board.position.y = TALLY.boardY;
    board.rotation.x = TALLY.tilt;
    tally.add(board);

    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(postGeo, woodMat);
      leg.position.set(side * 1.3, 0.65, 0);
      leg.scale.set(0.8, 1.3, 0.8);
      tally.add(leg);
    }

    // Unlit and dark, so an empty socket reads as a hole in the board rather
    // than as a grey button somebody might try to press.
    const socketGeo = ctx.res.geo(new THREE.CircleGeometry(0.19, ctx.quality.seg(14)));
    const socketMat = ctx.shared.flatMaterial({ color: 0x8a7350 });
    const starGeo = ctx.res.geo(new THREE.OctahedronGeometry(0.24, 0));
    starGeo.scale(1, 1, 0.5);
    const starMat = ctx.shared.toyMaterial({ color: ctx.palette.yellow, shiny: true });

    // Built once for the whole session and re-shown each round: a star per
    // round would be a fresh geometry every few seconds for as long as a child
    // keeps playing.
    const stars = [];
    for (let i = 0; i < MAX_COUNT; i++) {
      const x = (i - (MAX_COUNT - 1) / 2) * TALLY.spacing;

      // Standing a clear 0.06 proud of the board's front face. Coincident
      // surfaces z-fight, and which one wins is decided per pixel.
      const socket = new THREE.Mesh(socketGeo, socketMat);
      socket.position.set(x, 0, 0.16);
      board.add(socket);

      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(x, 0, 0.26);
      star.visible = false;
      star.userData.home = new THREE.Vector3(x, 0, 0.26);
      board.add(star);
      stars.push(star);
    }

    ctx.world.add(tally);

    /**
     * A paddock position in the board's own frame, which is where the stars
     * fly. The board only translates and tilts about X, so inverting that by
     * hand is exact and does not depend on when three last refreshed a world
     * matrix — or on how hard the camera happens to be shaking.
     */
    function toBoardSpace(x, y, z) {
      const px = x - TALLY.x;
      const py = y - TALLY.boardY;
      const pz = z - TALLY.z;
      const c = Math.cos(-TALLY.tilt);
      const s = Math.sin(-TALLY.tilt);
      return new THREE.Vector3(px, py * c - pz * s, py * s + pz * c);
    }

    let animals = [];
    let plaques = [];
    let round = null;
    let countAlong = null;
    let settled = false;

    function clear() {
      for (const a of animals) {
        ctx.world.remove(a.holder);
        for (const item of a.owned ?? []) item.dispose();
        a.owned = null;
      }
      animals = [];
      for (const p of plaques) ctx.world.remove(p);
      plaques = [];
    }

    function resetTally() {
      for (const star of stars) {
        // A flight still in the air when the round turns over would otherwise
        // land its star into the next round's empty row.
        star.userData.flight?.cancel();
        star.userData.flight = null;
        star.visible = false;
        star.position.copy(star.userData.home);
        star.rotation.set(0, 0, 0);
        star.scale.setScalar(1);
      }
    }

    /** Fly one star from an animal into its socket. Ignores a filled slot. */
    function dockStar(slot, fromX, fromY, fromZ) {
      const star = stars[slot];
      if (!star || star.visible) return;

      const from = toBoardSpace(fromX, fromY, fromZ);
      const to = star.userData.home;
      star.position.copy(from);
      star.scale.setScalar(0.6);
      star.visible = true;

      star.userData.flight = ctx.tween.to({
        ms: 620,
        ease: 'inOutCubic',
        onUpdate: (t) => {
          star.position.lerpVectors(from, to, t);
          // An arc: a star that slides in a straight line reads as a UI element
          // moving, not as a thing being carried across the paddock.
          star.position.y += Math.sin(t * Math.PI) * 1.1;
          // Exactly one turn, so it settles at the same angle as its socket.
          star.rotation.z = t * Math.PI * 2;
          star.scale.setScalar(0.6 + t * 0.4);
        },
        onDone: () => {
          star.position.copy(to);
          star.scale.setScalar(1);
          star.userData.flight = null;
          ctx.audio.play('sparkle', { step: Math.min(slot, 7) });
          pop(ctx, star, { amount: 0.4, ms: 240 });
        },
      });
    }

    function makePlaque(value, x, showPips) {
      // Three nested groups, each with exactly one job: the outer one is the
      // pick target and never moves, `grow` carries the round-end swell, and
      // `body` carries the tilt, the press and the pop. Two of those on one
      // object means whichever is written last in a frame silently wins.
      const group = new THREE.Group();
      group.position.set(x, PLAQUE_Y, PLAQUE_Z);
      // A couple of degrees of yaw each, so a row of plaques reads as objects
      // someone set down rather than as a control panel.
      group.rotation.y = ctx.rng.range(-0.05, 0.05);

      const shade = new THREE.Mesh(shadeGeo, shadeMat);
      // Invisible to the raycaster. It is a child of the plaque's pick group
      // and lies flat across a wide patch of mat, so without this a tap the
      // child aimed at empty ground walks up to the plaque and commits an
      // answer. The forgiveness fallback still aims at the group's own
      // position, so the real target is unchanged.
      shade.raycast = () => {};
      shade.rotation.x = -Math.PI / 2;
      // Sits just above the mat, and slightly forward of the plaque's centre
      // because the plaque leans back over its own foot.
      shade.position.set(0, -PLAQUE_Y + 0.03, 0.12);
      group.add(shade);

      const grow = new THREE.Group();
      group.add(grow);

      const body = new THREE.Group();
      body.rotation.x = PLAQUE_TILT;
      grow.add(body);

      const plate = new THREE.Mesh(
        plaqueGeo,
        // Shared cache, NOT registered: a fresh material per plaque per round
        // is unbounded growth, and the toy palette is a small fixed set.
        ctx.shared.toyMaterial({ color: ctx.rng.pick(ctx.toy) }),
      );
      plate.castShadow = true;
      body.add(plate);

      const digit = makeDigit(value, showPips ? 0.95 : 1.25, digitMat);
      digit.position.set(0, showPips ? 0.28 : 0, 0.17);
      body.add(digit);

      // Dice pips under the numeral. This is the dot-to-numeral bridge, and it
      // is what lets a child who cannot read a "3" still answer correctly.
      if (showPips && PIPS[value]) {
        for (const [px, py] of PIPS[value]) {
          const pip = new THREE.Mesh(pipGeo, digitMat);
          pip.position.set(px * 0.9, -0.45 + py * 0.35, 0.17);
          body.add(pip);
        }
      }

      group.userData = { value, baseScale: 1, target: 1, grow, body };
      return group;
    }

    function newRound() {
      clear();
      resetTally();
      settled = false;
      round = buildRound(ctx.diff.level, ctx.rng);
      countAlong = createCountAlong(round.answer);

      // One species, one colour. A mixed group invites "how many ducks?" and
      // destroys the question the game is actually asking.
      const species = ctx.rng.pick(SPECIES);
      const spots = animalLayout(round.answer, round.knobs.arrangement, ctx.rng);
      const homes = spots.map((spot) => ({ x: spot.x * 7, z: spot.z * 7 - 1.2 }));

      homes.forEach((home, i) => {
        const a = makeAnimal(species);
        // Registered for teardown AND tracked for the round rebuild, which
        // happens every few seconds and would otherwise leave every previous
        // round's animals resident for the rest of the session.
        a.geometries.forEach((g) => ctx.res.geo(g));
        a.materials.forEach((m) => ctx.res.mat(m));
        a.owned = [...a.geometries, ...a.materials];

        // The animal's own group breathes, and it does that by rewriting its
        // scale every frame — so hops and squashes go on a holder above it.
        // Sharing one object between the two means the breath quietly erases
        // the hop and nothing a child touches ever squashes.
        const holder = new THREE.Group();
        holder.position.set(home.x, 0, home.z);
        holder.scale.setScalar(ANIMAL_SCALE);
        holder.userData = { index: i };
        holder.add(a.group);
        ctx.world.add(holder);

        // Room to wander: half the gap to the nearest neighbour, less a body's
        // width, so a drifting animal can never close on another one far enough
        // for the pair to be miscounted as one.
        let nearest = Infinity;
        homes.forEach((other, j) => {
          if (j === i) return;
          nearest = Math.min(nearest, Math.hypot(other.x - home.x, other.z - home.z));
        });
        const room = Math.max(0, Math.min(WANDER_MAX, (nearest - BODY_CLEARANCE) / 2));

        animals.push({
          node: a.group,
          holder,
          index: i,
          homeX: home.x,
          homeZ: home.z,
          driftX: room,
          driftZ: room * 0.7,
          phase: ctx.rng.range(0, Math.PI * 2),
        });
      });

      const n = round.choices.length;
      const spanX = n * PLAQUE + (n - 1) * 0.55;
      round.choices.forEach((value, i) => {
        const x = -spanX / 2 + PLAQUE / 2 + i * (PLAQUE + 0.55);
        const p = makePlaque(value, x, round.knobs.pipsVisible);
        ctx.world.add(p);
        plaques.push(p);
      });

      // Demonstrate the mechanic once, automatically, so a child who has never
      // seen it still knows the animals are touchable. It does NOT spend a
      // tally slot: the child's own first tap has to be the one that fills the
      // first socket.
      ctx.timers.after(700, () => {
        if (animals[0]) bounce(animals[0], 0, { dock: false });
      });
    }

    function hopAnimal(animal, height, ms) {
      // Always take off from the ground. A second tap while an animal is still
      // in the air would otherwise capture the airborne height as its resting
      // height and strand it up there for the rest of the round.
      animal.holder.position.y = 0;
      hop(ctx, animal.holder, { height, ms, base: ANIMAL_SCALE });
    }

    /** One counted animal: hop, note, sparks, and a star onto the tally. */
    function bounce(animal, slot, { dock = true } = {}) {
      hopAnimal(animal, 0.85, 620);
      ctx.audio.play('chime', { step: Math.min(slot, 7) });
      ctx.particles.sparks({
        position: new THREE.Vector3(animal.holder.position.x, 1.4, animal.holder.position.z),
        count: 8,
        color: [ctx.palette.yellow, ctx.palette.white],
        speed: 2.4,
        size: 0.09,
        life: 0.5,
        gravity: 0.2,
      });
      if (dock) dockStar(slot, animal.holder.position.x, 1.5, animal.holder.position.z);
    }

    /** Push a plaque into itself, then hand back to resolve the round. */
    function pressPlaque(plaque, onDone) {
      const { body } = plaque.userData;
      ctx.tween.to({
        ms: 110,
        ease: 'outQuad',
        onUpdate: (t) => {
          // Along the face's own normal, which is tipped back — so the plaque
          // sinks down and away like something pushed, rather than sliding
          // toward the child.
          const d = t * 0.16;
          body.position.set(0, -d * FACE_Y, -d * FACE_Z);
        },
        onDone: () => {
          body.position.set(0, 0, 0);
          pop(ctx, body, { amount: 0.3, ms: 260 });
          onDone();
        },
      });
    }

    function resolveRound(correctPlaque) {
      settled = true;
      correctPlaque.userData.target = 1.28;
      for (const p of plaques) {
        // Quietly shrink, never dim, never remove. A plaque that darkens and
        // disappears is the most legible "you were wrong" signal a toddler
        // knows, and they learn it faster than any rule of the game.
        if (p !== correctPlaque) p.userData.target = 0.82;
      }

      ctx.audio.play('success', { step: Math.min(round.answer, 5) });
      celebrate(ctx, correctPlaque.position.clone().setY(PLAQUE_Y + 0.5), {
        colors: ctx.toy,
        scale: 1.05,
        shake: 0.16,
      });

      // The count-along parade runs on every round end, right or wrong, so the
      // answer is always shown rather than merely marked — and it fills in
      // whichever tally sockets the child did not fill themselves.
      animals.forEach((a, i) => {
        ctx.timers.after(180 + i * 190, () => bounce(a, i));
      });

      ctx.timers.after(900 + animals.length * 190, () => {
        ctx.diff.commit();
        newRound();
      });
    }

    ctx.input.onTap((e) => {
      if (settled) {
        // Never a dead touch. The parade runs for up to two seconds after an
        // answer, which is exactly when the paddock looks most inviting.
        ctx.audio.play('poof');
        const spot = ctx.picking.planeY(e.x, e.y, 0.15);
        if (spot) missPuff(ctx, spot);
        return;
      }

      const plaque = ctx.picking.pick(e.x, e.y, plaques, 60);
      if (plaque) {
        // Claim the round here, not after the press: a two-year-old can tap
        // twice inside a tenth of a second, and the second tap must not resolve
        // it again.
        settled = true;
        const correct = plaques.find((p) => p.userData.value === round.answer);
        const chose = plaque.userData.value === round.answer;
        pressPlaque(plaque, () => {
          if (chose) {
            ctx.diff.success();
          } else {
            // No wrong-answer sound at all. The nudge acknowledges the touch,
            // then attention moves to the right answer.
            ctx.audio.play('nudge');
            ctx.diff.struggle();
          }
          resolveRound(correct);
        });
        return;
      }

      const holders = animals.map((a) => a.holder);
      const hit = ctx.picking.pick(e.x, e.y, holders, 70);
      if (hit) {
        const animal = animals[hit.userData.index];
        const ordinal = countAlong.tap(hit.userData.index);
        if (ordinal !== null) bounce(animal, ordinal - 1);
        // Already counted: acknowledge the touch anyway with a smaller hop. A
        // second tap on the same animal must not sound the next note or fill
        // another socket, or the tally stops matching the paddock.
        else hopAnimal(animal, 0.4, 520);
        return;
      }

      ctx.audio.play('poof');
      const ground = ctx.picking.planeY(e.x, e.y, 0.15);
      if (ground) missPuff(ctx, ground);
    });

    newRound();

    return {
      camera,

      update(dt, t) {
        ctx.diff.tick(dt);

        for (const a of animals) {
          // A slow wander around the spawn point, from two out-of-phase sines
          // rather than a random walk: however long a round runs, an animal
          // cannot accumulate its way out of the spot the layout gave it.
          a.holder.position.x = a.homeX + Math.sin(t * 0.31 + a.phase) * a.driftX;
          a.holder.position.z = a.homeZ + Math.sin(t * 0.23 + a.phase * 1.7) * a.driftZ;
          a.holder.rotation.y = Math.sin(t * 0.19 + a.phase) * 0.28;
          // Height belongs to the hop tween; writing it here would fight it.
          a.node.userData.tick?.(dt, t + a.index * 0.6);
        }

        for (const p of plaques) {
          const { grow } = p.userData;
          const s = grow.scale.x;
          grow.scale.setScalar(s + (p.userData.target - s) * Math.min(1, dt * 8));
        }
      },
    };
  },
};
