// Screen shake.
//
// Applied to ctx.world — the group everything in a game lives in — and NOT to
// the camera. Moving the camera would invalidate every picking ray for the
// duration of the shake, so a child tapping during a celebration would miss.
//
// Clamped hard and summed, not queued. Three simultaneous pops must produce
// slightly more shake than one, never three times as much: for this audience a
// screen that lurches is not exciting, it is alarming, and on a tablet held
// close it is genuinely nauseating.

import * as THREE from 'three';

const MAX_AMPLITUDE = 0.09; // world units, roughly 9mm at our scale
const REFRACTORY_MS = 250;

export function createCameraFx({ world, reducedMotion = false } = {}) {
  let amplitude = 0;
  let remaining = 0;
  let duration = 0;
  let lastShakeAt = -Infinity;
  const base = new THREE.Vector3();
  let captured = false;

  return {
    /**
     * @param {number} amount 0..1, scaled to MAX_AMPLITUDE
     * @param {number} ms
     */
    shake(amount, ms = 140, nowMs = 0) {
      if (reducedMotion) return;
      // A refractory window rather than a queue: rapid repeats reinforce the
      // current shake instead of stacking into something violent.
      const fresh = nowMs - lastShakeAt > REFRACTORY_MS;
      lastShakeAt = nowMs;

      const next = Math.min(Math.abs(amount), 1) * MAX_AMPLITUDE;
      amplitude = fresh ? next : Math.min(MAX_AMPLITUDE, amplitude + next * 0.35);
      duration = Math.max(duration, ms / 1000);
      remaining = duration;
    },

    update(dt) {
      if (!world) return;

      if (remaining <= 0) {
        if (captured) {
          world.position.copy(base);
          captured = false;
          amplitude = 0;
          duration = 0;
        }
        return;
      }

      if (!captured) {
        base.copy(world.position);
        captured = true;
      }

      remaining -= dt;
      const t = Math.max(remaining, 0) / duration;
      // Decay quadratically so it settles rather than stopping dead.
      const a = amplitude * t * t;
      world.position.set(
        base.x + (Math.random() - 0.5) * 2 * a,
        base.y + (Math.random() - 0.5) * 2 * a,
        base.z,
      );

      if (remaining <= 0) {
        world.position.copy(base);
        captured = false;
        amplitude = 0;
        duration = 0;
      }
    },

    get active() {
      return remaining > 0;
    },
  };
}

export { MAX_AMPLITUDE, REFRACTORY_MS };
