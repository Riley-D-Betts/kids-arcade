// Fish Catch.
//
// A front-viewed tank. Drag a net through the water to scoop fish; a tap
// lunges, so a child who does not drag can still play. The bucket fills to
// six, tips over, giggles, and pours them back — endless and guilt-free.
//
// The tank is built as depth layers, front to back: the bucket stands outside
// the glass on the child's side, the pane and its glare are the front wall,
// the fish and the net swim just behind it, and the seaweed, the chest, the
// sandy floor and the rippling surface recede behind them. A front-on camera
// with nothing at different depths reads as a flat blue rectangle, and that is
// the only thing this game has to get right visually.

import * as THREE from 'three';
import { applyStandardRig } from '../../art/lighting.js';
import { createCamera } from '../../art/camera-rig.js';
import { buildEnvironment } from '../../art/environment.js';
import { roundedBox } from '../../art/shapes.js';
import { pop as juicePop, celebrate, collectTo, missPuff } from '../../engine/juice.js';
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
// The front pane sits in front of the fish and the net but BEHIND the bucket,
// which is what makes the bucket read as standing on the child's side of the
// glass rather than floating in the water.
const GLASS_Z = 2.2;
const BUCKET_Z = 3.2;
// Above the camera on purpose: the child sees the UNDERSIDE of the surface
// across the top of the frame, which is how a tank looks from a chair.
const SURFACE_Y = 5.8;

const FISH_COLORS = {
  goldfish: 0xff8c1a,
  guppy: 0x18c6c6,
  angelfish: 0xffd400,
  pufferfish: 0xff5fa2,
};

const FISH_COLOR_LIST = Object.values(FISH_COLORS);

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

    // --- the tank ---------------------------------------------------------
    // The vignette is off because this camera looks horizontally: a darkened
    // ground rim is seen edge-on and becomes a hard stripe across the sand.
    const env = buildEnvironment(ctx, 'tank', { vignette: false });
    const floorY = env.ground.position.y;

    // The waterline. Vertices ripple in Y, and at this grazing angle that
    // shows up as a moving silhouette along the near edge — a far better sell
    // than any amount of colour, and it costs one small buffer upload a frame.
    const surface = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(96, 42, ctx.quality.seg(32), ctx.quality.seg(12))),
      ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: 0x9beaf7,
          transparent: true,
          opacity: 0.5,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      ),
    );
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(0, SURFACE_Y, -18);
    // Behind every other transparent thing in the scene, always.
    surface.renderOrder = -50;
    ctx.world.add(surface);
    const surfacePos = surface.geometry.attributes.position;

    // The front pane. A near-invisible tint plus raking glare is all a child
    // needs to read "there is glass between me and the fish". Real refraction
    // would mean MeshPhysicalMaterial, which is banned here precisely because
    // it costs roughly three times the shader for an effect this size.
    const glass = new THREE.Mesh(
      ctx.res.geo(new THREE.PlaneGeometry(44, 30)),
      ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: 0xcdf3ff,
          transparent: true,
          opacity: 0.07,
          depthWrite: false,
        }),
      ),
    );
    glass.position.set(0, 1.7, GLASS_Z);
    glass.renderOrder = 40;
    ctx.world.add(glass);

    if (ctx.quality.decor) {
      // Two parallel streaks, not one: a single highlight reads as a smudge on
      // the screen, a pair reads as a window reflected in the pane.
      const glareGeo = ctx.res.geo(new THREE.PlaneGeometry(1, 1));
      const glareMat = ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.1,
          depthWrite: false,
        }),
      );
      for (const [x, y, w, h] of [
        [-2.3, 1.9, 0.85, 7.4],
        [-1.05, 0.6, 0.36, 4.2],
      ]) {
        const streak = new THREE.Mesh(glareGeo, glareMat);
        streak.scale.set(w, h, 1);
        streak.position.set(x, y, GLASS_Z + 0.06);
        streak.rotation.z = -0.62;
        streak.renderOrder = 41;
        ctx.world.add(streak);
      }
    }

    // Swaying seaweed. Decor only — the first thing dropped on a weak device.
    // Each stalk hangs in a group pivoted at its root, because a stalk that
    // rotates about its own middle slides its base sideways through the sand
    // and reads as floating rather than growing.
    const weeds = [];
    if (ctx.quality.decor) {
      const weedGeo = ctx.res.geo(new THREE.CapsuleGeometry(0.16, 2.4, 3, 8));
      const weedMat = ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.green }));
      for (let i = 0; i < 7; i++) {
        const stalk = new THREE.Mesh(weedGeo, weedMat);
        stalk.position.y = 1.36; // half the capsule, so the group's origin is the root
        const w = new THREE.Group();
        w.add(stalk);
        w.position.set(ctx.rng.range(-13, 13), floorY + 0.1, -5.5);
        w.scale.y = ctx.rng.range(0.7, 1.5);
        w.userData.phase = ctx.rng.range(0, Math.PI * 2);
        ctx.world.add(w);
        weeds.push(w);
      }
    }

    // A sunken chest in the back corner, bubbling. Set dressing, but it gives
    // the tank a far corner to look into and a reason for the bubbles.
    let chestVent = null;
    if (ctx.quality.decor) {
      const wood = ctx.shared.toyMaterial({ color: ctx.palette.brown });
      const gold = ctx.shared.toyMaterial({ color: ctx.palette.yellow, shiny: true });

      const chest = new THREE.Group();

      const box = new THREE.Mesh(ctx.res.geo(roundedBox(3, 1.3, 1.7, 0.16)), wood);
      box.position.y = 0.65;
      chest.add(box);

      // A half cylinder laid on its side: the domed lid is what makes this
      // read as treasure rather than as a crate.
      const lid = new THREE.Mesh(
        ctx.res.geo(
          new THREE.CylinderGeometry(0.85, 0.85, 3, ctx.quality.seg(14), 1, false, 0, Math.PI),
        ),
        wood,
      );
      lid.rotation.z = Math.PI / 2;
      lid.position.y = 1.3;
      chest.add(lid);

      const band = new THREE.Mesh(ctx.res.geo(new THREE.BoxGeometry(3.08, 0.22, 1.78)), gold);
      band.position.y = 0.62;
      chest.add(band);

      const latch = new THREE.Mesh(ctx.res.geo(new THREE.BoxGeometry(0.34, 0.44, 0.14)), gold);
      latch.position.set(0, 1.16, 0.88);
      chest.add(latch);

      chest.position.set(-8.6, floorY, -9.5);
      chest.rotation.y = 0.34;
      ctx.world.add(chest);

      chestVent = new THREE.Vector3(-8.6, floorY + 2.2, -9.3);
    }

    // Bubbles. Steady rising motion is the single cheapest thing that turns a
    // blue room into water, and children track it even when nothing else moves.
    const bubbles = [];
    if (ctx.quality.decor) {
      const bubbleGeo = ctx.res.geo(
        new THREE.SphereGeometry(0.14, ctx.quality.seg(9), ctx.quality.seg(7)),
      );
      const bubbleMat = ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: 0xdff7ff,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        }),
      );
      for (let i = 0; i < 12; i++) {
        // Every third one streams out of the chest, so the chest is visibly
        // the source rather than the bubbles being weather.
        const fromChest = chestVent && i % 3 === 0;
        const b = new THREE.Mesh(bubbleGeo, bubbleMat);
        b.userData = {
          x: fromChest ? chestVent.x + ctx.rng.range(-0.35, 0.35) : ctx.rng.range(-7, 7),
          z: fromChest ? chestVent.z : ctx.rng.range(-8, 0.5),
          baseY: fromChest ? chestVent.y : floorY + ctx.rng.range(0.4, 2.6),
          speed: ctx.rng.range(0.7, 1.6),
          sway: ctx.rng.range(0.12, 0.45),
          phase: ctx.rng.range(0, Math.PI * 2),
        };
        b.position.set(b.userData.x, b.userData.baseY + ctx.rng.range(0, 9), b.userData.z);
        b.scale.setScalar(ctx.rng.range(0.45, 1.25));
        ctx.world.add(b);
        bubbles.push(b);
      }
    }

    // --- the bucket -------------------------------------------------------
    //
    // The only "score" this game keeps, and deliberately not a number: a child
    // reads how full it is from across the room. When it fills it tips over and
    // hands everything straight back, so there is nothing to lose and nothing
    // to protect.
    const BUCKET_H = 1.15;
    const FILL_H = BUCKET_H - 0.12;
    const TIP_ANGLE = 1.15;

    // The group's origin is the bucket's FOOT, so tipping rotates it over its
    // own base the way a real bucket goes rather than about its middle.
    const bucketGroup = new THREE.Group();
    const bucketMouth = new THREE.Object3D();
    let bucketFill = null;
    {
      const wallMat = ctx.res.mat(
        new THREE.MeshLambertMaterial({ color: ctx.palette.red, side: THREE.DoubleSide }),
      );
      // Open-ended, so the child can see the level rise INSIDE the bucket.
      const wall = new THREE.Mesh(
        ctx.res.geo(
          new THREE.CylinderGeometry(0.62, 0.47, BUCKET_H, ctx.quality.seg(18), 1, true),
        ),
        wallMat,
      );
      wall.position.y = BUCKET_H / 2;
      bucketGroup.add(wall);

      const base = new THREE.Mesh(
        ctx.res.geo(new THREE.CircleGeometry(0.47, ctx.quality.seg(18))),
        wallMat,
      );
      base.rotation.x = -Math.PI / 2;
      base.position.y = 0.02;
      bucketGroup.add(base);

      const rim = new THREE.Mesh(
        ctx.res.geo(new THREE.TorusGeometry(0.62, 0.06, 6, ctx.quality.seg(18))),
        ctx.shared.toyMaterial({ color: ctx.palette.cream }),
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.y = BUCKET_H;
      bucketGroup.add(rim);

      const handle = new THREE.Mesh(
        ctx.res.geo(new THREE.TorusGeometry(0.66, 0.045, 5, ctx.quality.seg(16), Math.PI)),
        ctx.shared.toyMaterial({ color: ctx.palette.cream }),
      );
      handle.position.y = BUCKET_H;
      bucketGroup.add(handle);

      // A straight column narrower than the bucket's narrowest point, so no
      // amount of scaling can ever push it out through the tapered wall.
      bucketFill = new THREE.Mesh(
        ctx.res.geo(new THREE.CylinderGeometry(0.44, 0.44, FILL_H, ctx.quality.seg(16))),
        ctx.res.mat(new THREE.MeshLambertMaterial({ color: ctx.palette.teal })),
      );
      bucketFill.visible = false;
      bucketGroup.add(bucketFill);

      // An empty marker at the lip. Everything that has to aim at the bucket —
      // a caught fish, the splash, the pour — reads its world position, so it
      // stays correct while the bucket tips.
      bucketMouth.position.y = BUCKET_H + 0.1;
      bucketGroup.add(bucketMouth);
    }
    // Overwritten by measure() from the real frame; this is only so the bucket
    // is never left standing at the world origin in the middle of the tank.
    bucketGroup.position.set(3.1, -1.15, BUCKET_Z);
    ctx.world.add(bucketGroup);

    let fillTarget = 0;
    let fillShown = 0;
    const mouthAt = new THREE.Vector3();

    function mouthWorld() {
      return bucketMouth.getWorldPosition(mouthAt);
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
      if (tl && br) {
        const pad = 1.2;
        bounds = {
          minX: Math.min(tl.x, br.x) + pad,
          maxX: Math.max(tl.x, br.x) - pad,
          minY: Math.min(tl.y, br.y) + pad,
          maxY: Math.max(tl.y, br.y) - pad,
        };
      }

      // The bucket parks in the bottom corner of the FRAME rather than at a
      // fixed world position, so on a wider screen it stays tucked out of the
      // play area instead of drifting into the middle of the tank.
      const corner = ctx.picking.planeZ(
        ctx.layout.w,
        ctx.layout.h,
        camera.position.z - BUCKET_Z,
      );
      if (corner) bucketGroup.position.set(corner.x - 0.95, corner.y - 0.18, BUCKET_Z);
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
    // A wireframe cone is a perfect net bag for no cost at all. It sits in a
    // pivot at the hoop plane, wide at the rim and tapering away from the
    // handle, so the trailing tilt below swings from the rim instead of
    // dragging the bag's mouth off it.
    const bagPivot = new THREE.Group();
    const bag = new THREE.Mesh(
      ctx.res.geo(new THREE.ConeGeometry(HOOP_R, 1.45, 12, 3, true)),
      ctx.res.mat(
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          wireframe: true,
          transparent: true,
          opacity: 0.7,
        }),
      ),
    );
    bag.position.y = 0.725;
    bagPivot.add(bag);
    net.add(bagPivot);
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

    // Bag follow-through, as two damped springs driven by the hoop's velocity.
    let bagTilt = 0;
    let bagTiltVel = 0;
    let bagStretch = 0;
    let bagStretchVel = 0;
    let prevNetX = 0;
    let prevNetY = 0;

    // One scoop, from the finger going down to the finger coming up. Used only
    // to decide whether the scoop found anything.
    let scooping = false;
    let scoopCaught = false;
    const puffAt = new THREE.Vector3();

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
      // The snap is a teleport, not a swing: seeding the previous position from
      // it stops the bag spring seeing an enormous fake velocity and flailing.
      prevNetX = net.position.x;
      prevNetY = net.position.y;
      scooping = true;
      scoopCaught = false;
      // A tap lunges, so a child who presses instead of dragging still catches.
      lunge = 1;
      ctx.audio.play('whoosh');
    });
    ctx.input.onMove((e) => moveNet(e.x, e.y));

    /** A scoop that found nothing still has to leave something behind. */
    function endScoop() {
      hasTouch = false;
      if (!scooping) return;
      scooping = false;
      if (!scoopCaught) {
        missPuff(ctx, puffAt.set(net.position.x, net.position.y, PLANE_Z));
      }
    }

    ctx.input.onTap(endScoop);
    ctx.input.onDragEnd(endScoop);
    ctx.input.onCancel(endScoop);

    /** A fish has finished its flight into the bucket. */
    function landInBucket() {
      juicePop(ctx, bucketGroup, { amount: 0.2, ms: 240 });
      ctx.particles.sparks({
        position: mouthWorld(),
        count: 8,
        color: [ctx.palette.white, ctx.palette.teal],
        speed: 2.2,
        size: 0.09,
        life: 0.4,
        gravity: 0.7,
      });
    }

    function pourOut() {
      const p = mouthWorld().clone();
      celebrate(ctx, p, { colors: FISH_COLOR_LIST, scale: 1.05, shake: 0.26 });
      // A directed spill back into the tank, so the fish visibly go home
      // rather than simply ceasing to be in the bucket.
      ctx.particles.burst({
        position: p,
        count: 20,
        color: FISH_COLOR_LIST,
        speed: 4.2,
        spread: 0.7,
        size: 0.19,
        life: 1.2,
        direction: new THREE.Vector3(-0.55, -0.35, -0.75).normalize(),
      });
    }

    function tipBucket() {
      // Hold it visibly full for a beat first. A bucket that empties on the
      // same frame it fills never looks full at all.
      fillTarget = 1;
      ctx.timers.after(420, () => {
        let poured = false;
        ctx.audio.play('cheer');
        ctx.tween.to({
          from: 0,
          to: 1,
          ms: 1100,
          ease: 'linear',
          onUpdate: (k) => {
            let a;
            if (k < 0.22) a = (k / 0.22) ** 0.6; // over it goes
            else if (k < 0.6) a = 1; // hang there while it empties
            else {
              const u = (k - 0.6) / 0.4;
              // Righting itself with one small counter-swing, damped to zero.
              a = (1 - u) ** 1.7 - Math.sin(u * Math.PI * 1.6) * 0.09 * (1 - u);
            }
            bucketGroup.rotation.z = a * TIP_ANGLE;
            if (!poured && k >= 0.24) {
              poured = true;
              fillTarget = 0;
              pourOut();
            }
          },
          onDone: () => {
            bucketGroup.rotation.z = 0;
          },
        });
      });
    }

    function catchFish(entry, index) {
      // Out of the swim list first: from here on nothing else moves, scales or
      // re-catches this fish, which leaves its exit animation free to own it.
      fish.splice(index, 1);
      scoopCaught = true;

      const mesh = entry.mesh;

      ctx.audio.play('pop');
      ctx.audio.play('chime', { step: Math.min(bucket.held, 7) });
      ctx.particles.sparks({
        position: mesh.position.clone(),
        count: 14,
        color: [ctx.palette.white, FISH_COLORS[mesh.userData.species]],
        speed: 3,
        size: 0.1,
        life: 0.5,
        gravity: 0.1,
      });

      // A pop, then a flight into the bucket: the fish is TAKEN, not deleted.
      // The base scale comes off the mesh because a pufferfish caught mid-puff
      // is sitting at 1.6 and must not snap back to 1 on its way out.
      juicePop(ctx, mesh, { amount: 0.4, ms: 200, base: mesh.scale.x });
      ctx.timers.after(240, () => {
        collectTo(ctx, mesh, mouthWorld().clone(), {
          ms: 420,
          onDone: () => {
            ctx.world.remove(mesh);
            landInBucket();
          },
        });
      });

      ctx.diff.success();

      if (bucket.add()) {
        // Tipped over. Everything comes back, with a laugh.
        tipBucket();
        ctx.diff.commit();
        knobs = knobsFor(ctx.diff.level);
      } else {
        // Never downward: a fish caught during the beat where the bucket is
        // sitting full, waiting to tip, must not empty it early.
        fillTarget = Math.max(fillTarget, bucket.fraction);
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

        // The bag trails the hoop. A net that moves as one rigid piece reads as
        // a cursor; a bag that swings out behind the rim and rings down after
        // the hand stops reads as cloth being pulled through water. Integration
        // uses a capped step so a long frame after a stall cannot make either
        // spring explode.
        const h = Math.min(dt, 1 / 30);
        const vx = (net.position.x - prevNetX) / Math.max(dt, 1e-4);
        const vy = (net.position.y - prevNetY) / Math.max(dt, 1e-4);
        prevNetX = net.position.x;
        prevNetY = net.position.y;

        const tiltTarget = THREE.MathUtils.clamp(vx * 0.05, -0.6, 0.6);
        bagTiltVel += (tiltTarget - bagTilt) * 55 * h;
        bagTiltVel -= bagTiltVel * 9 * h;
        bagTilt += bagTiltVel * h;
        bagPivot.rotation.z = THREE.MathUtils.clamp(bagTilt, -0.8, 0.8);

        // Vertical drag stretches the bag instead of tilting it, because the
        // bag already points along the axis it would have to fold onto.
        const stretchTarget = THREE.MathUtils.clamp(vy * 0.03, -0.3, 0.3);
        bagStretchVel += (stretchTarget - bagStretch) * 55 * h;
        bagStretchVel -= bagStretchVel * 9 * h;
        bagStretch += bagStretchVel * h;
        const sy = 1 + THREE.MathUtils.clamp(bagStretch, -0.35, 0.35);
        // Capped at 1: the bag's mouth is sewn to the rim, so a compression
        // that widened it would push mesh out through the outside of the hoop.
        const sxz = Math.min(1, 1 / Math.sqrt(sy));
        bagPivot.scale.set(sxz, sy, sxz);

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

        // The fill eases rather than stepping, so the level is still visibly
        // rising as the caught fish arrives.
        fillShown += (fillTarget - fillShown) * Math.min(1, dt * 5);
        bucketFill.visible = fillShown > 0.02;
        if (bucketFill.visible) {
          bucketFill.scale.y = fillShown;
          bucketFill.position.y = 0.05 + (fillShown * FILL_H) / 2;
        }

        for (const w of weeds) {
          w.rotation.z = Math.sin(t * 1.1 + w.userData.phase) * 0.16;
        }

        for (const b of bubbles) {
          const d = b.userData;
          b.position.y += d.speed * dt;
          b.position.x = d.x + Math.sin(t * 1.6 + d.phase) * d.sway;
          if (b.position.y > SURFACE_Y - 0.2) b.position.y = d.baseY;
        }

        // The surface wave. Local Z on this plane is world Y after the rotation
        // above, so this displaces height, not depth.
        for (let i = 0; i < surfacePos.count; i++) {
          const x = surfacePos.getX(i);
          const y = surfacePos.getY(i);
          surfacePos.setZ(
            i,
            Math.sin(x * 0.28 + t * 1.1) * 0.13 + Math.sin(y * 0.4 - t * 0.8) * 0.09,
          );
        }
        surfacePos.needsUpdate = true;
      },
    };
  },
};
