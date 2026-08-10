// Juice.
//
// For this audience the response IS the game. A two-year-old is not playing
// Balloon Pop for the balloons; they are playing it because touching a thing
// makes the thing do something enormous. The mechanics were correct before
// this file existed and the games still felt flat, because every response was
// a single instantaneous swap: object gone, one burst, one chime.
//
// Everything here is driven off the game clock through the existing tween
// runner, so it pauses with the app and cannot outlive a teardown.
//
// The shapes that matter, in order of how much they buy:
//
//   ANTICIPATION — a thing about to move first moves slightly the other way.
//   OVERSHOOT    — it passes its target and settles back.
//   FOLLOW-THROUGH — it keeps wobbling after it arrives.
//
// Squash and stretch preserve volume: something squashed flat gets wider. That
// one detail is the difference between "scaled" and "made of rubber".

import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Volume-preserving squash. amount > 0 squashes flat, < 0 stretches tall.
 * @param {THREE.Object3D} object
 * @param {number} amount roughly -0.6..0.6
 * @param {number} [base] the object's resting scale
 */
export function setSquash(object, amount, base = 1) {
  const a = Math.max(-0.85, Math.min(0.85, amount));
  const y = 1 - a;
  const xz = 1 / Math.sqrt(y);
  object.scale.set(base * xz, base * y, base * xz);
}

/**
 * The standard "you touched it" response: a fast squash, a bigger stretch
 * past resting, then a settle. Roughly 260ms end to end.
 *
 * Use this on ANYTHING a child can touch. Consistency across the arcade is
 * worth more than a bespoke curve per game — a child learns "things I touch
 * do this" once, and it transfers.
 */
export function pop(ctx, object, { amount = 0.36, ms = 260, base = 1 } = {}) {
  const handle = { cancelled: false };

  ctx.tween.to({
    from: 0,
    to: 1,
    ms,
    ease: 'linear',
    onUpdate: (t) => {
      if (handle.cancelled) return;
      // Squash hard and briefly, then overshoot and ring down.
      let a;
      if (t < 0.18) a = (t / 0.18) * amount;
      else {
        const k = (t - 0.18) / 0.82;
        a = -amount * 0.75 * Math.sin(k * Math.PI * 1.6) * (1 - k) ** 1.4;
      }
      setSquash(object, a, base);
    },
    onDone: () => {
      if (!handle.cancelled) object.scale.setScalar(base);
    },
  });

  return handle;
}

/**
 * Press feedback while a finger is held down. Instant, no easing — the child
 * must see the object react on contact, not 80ms later.
 */
export function pressDown(object, base = 1) {
  setSquash(object, 0.2, base);
}

export function pressUp(object, base = 1) {
  object.scale.setScalar(base);
}

/**
 * A hop with anticipation: crouch, launch, land with a squash.
 * Used for animals, and for anything that should read as alive.
 */
export function hop(ctx, object, { height = 0.9, ms = 620, base = 1, onLand } = {}) {
  const baseY = object.position.y;
  ctx.tween.to({
    from: 0,
    to: 1,
    ms,
    ease: 'linear',
    onUpdate: (t) => {
      if (t < 0.16) {
        // Crouch first. Without this the hop reads as teleporting upward.
        const k = t / 0.16;
        setSquash(object, 0.26 * k, base);
        object.position.y = baseY;
      } else if (t < 0.82) {
        const k = (t - 0.16) / 0.66;
        const arc = Math.sin(k * Math.PI);
        object.position.y = baseY + arc * height;
        setSquash(object, -0.18 * arc, base);
      } else {
        const k = (t - 0.82) / 0.18;
        object.position.y = baseY;
        setSquash(object, 0.3 * (1 - k) * Math.cos(k * Math.PI * 2), base);
      }
    },
    onDone: () => {
      object.position.y = baseY;
      object.scale.setScalar(base);
      onLand?.();
    },
  });
}

/**
 * A quick shake, for "not that one" — never a head-shake, which reads as
 * refusal. This is a bounce-back-and-settle: the object moves, comes back,
 * and rings down, which reads as "that didn't fit" rather than "no".
 */
export function nudgeShake(ctx, object, { amount = 0.12, ms = 420 } = {}) {
  const baseRot = object.rotation.z;
  ctx.tween.to({
    from: 0,
    to: 1,
    ms,
    ease: 'linear',
    onUpdate: (t) => {
      object.rotation.z = baseRot + Math.sin(t * Math.PI * 4) * amount * (1 - t) ** 1.5;
    },
    onDone: () => {
      object.rotation.z = baseRot;
    },
  });
}

/**
 * Rise, spin and shrink away — the standard "collected" exit.
 * Reads as the object being taken rather than deleted.
 */
export function collectTo(ctx, object, target, { ms = 620, onDone } = {}) {
  const from = object.position.clone();
  const baseScale = object.scale.x;
  ctx.tween.to({
    from: 0,
    to: 1,
    ms,
    ease: 'inOutCubic',
    onUpdate: (t) => {
      object.position.lerpVectors(from, target, t);
      // An arc, so it does not travel in a dead straight line.
      object.position.y += Math.sin(t * Math.PI) * 1.4;
      object.rotation.y += 0.24;
      object.scale.setScalar(baseScale * (1 - t * 0.7));
    },
    onDone: () => {
      object.scale.setScalar(baseScale);
      onDone?.();
    },
  });
}

/**
 * A layered celebration burst: chunky confetti, bright sparks, and a ring of
 * slower drifting flakes. Three layers rather than one is most of what makes a
 * burst feel expensive.
 */
export function celebrate(ctx, position, { colors, scale = 1, shake = 0.2 } = {}) {
  const palette = colors ?? ctx.toy;

  ctx.particles.burst({
    position,
    count: Math.round(26 * scale),
    color: palette,
    speed: 5.5 * scale,
    size: 0.2 * scale,
    life: 0.95,
  });
  ctx.particles.sparks({
    position,
    count: Math.round(34 * scale),
    color: [ctx.palette.white, ctx.palette.yellow],
    speed: 7 * scale,
    size: 0.12 * scale,
    life: 0.6,
    gravity: 0.3,
  });
  // A slow outer ring that hangs in the air after the fast layers are gone.
  ctx.particles.burst({
    position,
    count: Math.round(14 * scale),
    color: palette,
    speed: 2.2 * scale,
    size: 0.26 * scale,
    life: 1.5,
    gravity: 0.35,
    drag: 0.06,
  });

  if (shake > 0) ctx.cam.shake(shake, 160, performance.now());
}

/**
 * A soft puff for a touch that hit nothing. Acknowledges without pretending
 * something happened — nothing the child does is ever ignored.
 */
export function missPuff(ctx, position) {
  ctx.particles.sparks({
    position,
    count: 7,
    color: ctx.palette.white,
    speed: 1.8,
    size: 0.09,
    life: 0.38,
    gravity: 0,
  });
}

export { UP };
