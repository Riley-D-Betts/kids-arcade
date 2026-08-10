// Balloon Pop's pure logic. No THREE, no DOM — so the rules that decide
// whether a two-year-old can play are testable directly.

/**
 * The difficulty knobs, per rung.
 *
 * forgivenessPx is the single most important number in the game. It is the
 * screen-space radius around a balloon that still counts as a hit, and it is
 * what makes the same game playable by a two-year-old and interesting to a
 * five-year-old without either of them being able to perceive the difference.
 * A toddler's fingertip covers roughly 40 CSS px and they cannot see what is
 * under it.
 */
export const KNOBS = {
  forgivenessPx: [90, 74, 58, 44, 32],
  maxConcurrent: [2, 3, 4, 5, 7],
  riseSpeed: [0.25, 0.4, 0.55, 0.72, 0.9],
  radius: [1.75, 1.5, 1.28, 1.06, 0.85],
  sway: [0, 0.15, 0.3, 0.45, 0.6],
  spawnIntervalMs: [2400, 2000, 1600, 1150, 700],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.forgivenessPx.length - 1));
  return {
    forgivenessPx: KNOBS.forgivenessPx[i],
    maxConcurrent: KNOBS.maxConcurrent[i],
    riseSpeed: KNOBS.riseSpeed[i],
    radius: KNOBS.radius[i],
    sway: KNOBS.sway[i],
    spawnIntervalMs: KNOBS.spawnIntervalMs[i],
  };
}

/** A pop within this long of the previous one continues the rising run. */
export const LADDER_WINDOW_S = 1.5;

/** One pointer may pop at most this often. Stops a smear clearing the screen. */
export const POP_COOLDOWN_S = 0.09;

/**
 * Decides when to spawn.
 *
 * The rule that matters is the floor, not the interval: there must ALWAYS be
 * at least one balloon on screen. A child who looks up at an empty sky has
 * nothing to act on, and for a two-year-old "nothing is happening" is
 * indistinguishable from "this is broken".
 */
export function createSpawner({ knobs }) {
  let sinceSpawn = 0;
  let current = knobs;

  return {
    setKnobs(next) {
      current = next;
    },
    /**
     * @param {number} dt seconds
     * @param {number} active how many balloons are alive right now
     * @returns {number} how many to spawn this frame
     */
    step(dt, active) {
      sinceSpawn += dt * 1000;

      // The floor overrides the timer entirely.
      if (active === 0) {
        sinceSpawn = 0;
        return 1;
      }
      if (active >= current.maxConcurrent) return 0;
      if (sinceSpawn < current.spawnIntervalMs) return 0;

      sinceSpawn = 0;
      return 1;
    },
  };
}

/**
 * The rising chime ladder. Consecutive pops walk up a pentatonic scale, so a
 * streak sounds like an achievement without anything ever being announced.
 */
export function createLadder({ windowS = LADDER_WINDOW_S, steps = 8 } = {}) {
  let step = 0;
  let lastAt = -Infinity;

  return {
    get step() {
      return step;
    },
    /** @returns {number} the ladder step this pop should sound at */
    next(nowS) {
      if (nowS - lastAt > windowS) step = 0;
      else step = Math.min(step + 1, steps - 1);
      lastAt = nowS;
      return step;
    },
    reset() {
      step = 0;
      lastAt = -Infinity;
    },
  };
}

/**
 * Per-pointer pop rate limiting.
 *
 * A toddler's instinctive response to a screen full of targets is to smear a
 * flat hand across it. That must pop balloons — a pointerdown-only game goes
 * dead for the whole stroke — but it must not clear the entire sky in one
 * swipe, or there is nothing left to do.
 */
export function createPopLimiter({ cooldownS = POP_COOLDOWN_S } = {}) {
  const last = new Map();
  return {
    allow(pointerId, nowS) {
      const previous = last.get(pointerId) ?? -Infinity;
      if (nowS - previous < cooldownS) return false;
      last.set(pointerId, nowS);
      return true;
    },
    release(pointerId) {
      last.delete(pointerId);
    },
    get tracked() {
      return last.size;
    },
  };
}
