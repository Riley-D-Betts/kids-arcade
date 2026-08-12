// Fireworks' pure logic: burst patterns, charge curve, and the engagement
// scaling that keeps the first touch of a session gentle.

/** Seconds a hold takes to reach full charge. */
export const CHARGE_S = 1.2;
/** Charge multiplies burst size and particle count between these. */
export const CHARGE_MIN = 1.0;
export const CHARGE_MAX = 1.9;
/** A drag emits at most one rocket this often. */
export const STREAM_INTERVAL_S = 0.18;
/** No touch for this long and the sky starts entertaining itself. */
export const IDLE_RESCUE_S = 6;
/** Concurrency caps. More than this is mush, not spectacle. */
export const MAX_SHELLS = 3;

/**
 * How big and loud the show is allowed to get, from 0 to 1.
 *
 * Deliberately NOT a function of the first touch. A child who taps once out of
 * curiosity must not be met with the loudest, brightest thing the app can do —
 * that is startling, and a startled two-year-old puts the tablet down. It
 * climbs with sustained engagement and decays when they stop.
 */
export function createEngagement({ rise = 0.16, decay = 0.06 } = {}) {
  let value = 0;
  return {
    get value() {
      return value;
    },
    touch() {
      value = Math.min(1, value + rise);
    },
    tick(dt) {
      value = Math.max(0, value - decay * dt);
    },
    reset() {
      value = 0;
    },
  };
}

/** 0..1 over CHARGE_S, then held. */
export function chargeAmount(heldS) {
  return Math.min(Math.max(heldS, 0), CHARGE_S) / CHARGE_S;
}

export function chargeScale(heldS) {
  return CHARGE_MIN + (CHARGE_MAX - CHARGE_MIN) * chargeAmount(heldS);
}

/**
 * Burst patterns as pure velocity generators.
 *
 * Each returns an array of {x, y, z} unit-ish velocities. Keeping them pure
 * means a pattern can be checked for symmetry and particle count without a
 * renderer, and a new one cannot silently emit ten thousand particles.
 */
export const PATTERNS = {
  /** Even shell in all directions. */
  sphere(count, rng) {
    const out = [];
    for (let i = 0; i < count; i++) {
      // Golden-angle spiral: even coverage without clumping at the poles,
      // which a naive random sphere always shows.
      const y = 1 - (i / Math.max(count - 1, 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = i * 2.399963;
      out.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r * 0.6 });
    }
    return out;
  },

  /** A flat ring facing the viewer. */
  ring(count, rng) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const jitter = 0.9 + rng() * 0.2;
      out.push({ x: Math.cos(a) * jitter, y: Math.sin(a) * jitter, z: (rng() - 0.5) * 0.12 });
    }
    return out;
  },

  /** Drooping trails. Slower, heavier, falls away. */
  willow(count, rng) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 0.55 + rng() * 0.35;
      out.push({ x: Math.cos(a) * r, y: Math.abs(Math.sin(a)) * r * 0.8 + 0.25, z: (rng() - 0.5) * 0.4 });
    }
    return out;
  },

  /** Fat upward fronds. */
  palm(count, rng) {
    const out = [];
    const arms = 7;
    for (let i = 0; i < count; i++) {
      const arm = i % arms;
      const a = (arm / arms) * Math.PI * 2;
      const along = 0.35 + (i / count) * 0.8;
      out.push({
        x: Math.cos(a) * along,
        y: 0.55 + Math.sin(a) * along * 0.35,
        z: Math.sin(a) * along * 0.4,
      });
    }
    return out;
  },

  /**
   * A double shell: a tight slow inner ring inside a wide fast outer one.
   *
   * The two speeds are the entire effect — two rings travelling at one speed
   * is just a thicker `ring`. The speeds ride in the vector LENGTHS; see
   * SPEED_FROM_LENGTH.
   */
  chrysanthemum(count, rng) {
    const out = [];
    // Interleaved rather than split down the middle, so both rings are evenly
    // covered at any count, including a one-particle burst.
    const outerCount = Math.ceil(count / 2);
    const innerCount = count - outerCount;
    for (let i = 0; i < count; i++) {
      const isOuter = i % 2 === 0;
      const ringSize = Math.max(isOuter ? outerCount : innerCount, 1);
      // The inner ring is offset half a step so its spokes sit in the gaps of
      // the outer one rather than hiding directly behind them.
      const a = (Math.floor(i / 2) / ringSize) * Math.PI * 2 + (isOuter ? 0 : 0.42);
      // The outer ring stays inside the reach of a plain `ring` so a charged
      // shell still opens on screen; the inner one is less than half of it,
      // which is the gap that makes two rings read as two.
      const r = (isOuter ? 1.05 : 0.46) * (0.94 + rng() * 0.12);
      out.push({
        x: Math.cos(a) * r,
        y: Math.sin(a) * r,
        // Barely any depth: a flat shell facing the viewer reads as a ring,
        // a fat one reads as mush from this camera.
        z: (rng() - 0.5) * 0.18 * r,
      });
    }
    return out;
  },

  /**
   * A tight directional spray with a long tail: one axis, a narrow cone, and
   * particle speeds running from a slow tail to a fast head. The spread of
   * speeds along one line is what draws the streak.
   */
  comet(count, rng) {
    const out = [];
    // One axis for the whole shell, always biased upward so the tail hangs
    // over the skyline instead of diving into it.
    const a = rng() * Math.PI * 2;
    const ax = Math.cos(a) * 0.85;
    const ay = Math.sin(a) * 0.45 + 0.62;
    const len = Math.hypot(ax, ay) || 1;
    const dx = ax / len;
    const dy = ay / len;

    for (let i = 0; i < count; i++) {
      const reach = 0.2 + (i / count) * 1.0;
      // Sideways jitter scaled by reach, so the cone stays narrow at the head
      // and the tail does not fan out into a fountain.
      const side = (rng() - 0.5) * 0.16;
      out.push({
        x: (dx - dy * side) * reach,
        y: (dy + dx * side) * reach,
        z: (rng() - 0.5) * 0.1 * reach,
      });
    }
    return out;
  },
};

export const PATTERN_NAMES = Object.keys(PATTERNS);

/**
 * Patterns whose per-particle SPEED is carried in the LENGTH of each vector.
 *
 * The particle system normalises the direction it is handed, so a shell that
 * needs two speeds at once — an inner and an outer ring, or a head and a tail —
 * has nowhere else to put it. Everything else fires at a single speed and its
 * lengths are ignored.
 */
export const SPEED_FROM_LENGTH = new Set(['chrysanthemum', 'comet']);

/**
 * Pattern choice scales with engagement: the quiet early bursts are simple
 * spheres, the elaborate ones only appear once a child is clearly playing.
 *
 * The high-engagement pool is every pattern there is, so a new entry in
 * PATTERNS joins it automatically and can never be reachable before a child
 * has settled in.
 */
export function pickPattern(engagement, rng) {
  if (engagement < 0.25) return 'sphere';
  const pool = engagement < 0.6 ? ['sphere', 'ring'] : PATTERN_NAMES;
  return pool[Math.floor(rng() * pool.length)];
}

/**
 * Ambient fireworks when nobody has touched the screen for a while.
 *
 * A static screen is how a child decides an app is finished with them. This
 * keeps the sky alive so the game invites a return rather than waiting for one.
 */
export function createIdleRescue({ idleS = IDLE_RESCUE_S, minGapS = 2.5, maxGapS = 4 } = {}) {
  let sinceTouch = 0;
  let sinceAmbient = 0;
  let nextGap = minGapS;

  return {
    touch() {
      sinceTouch = 0;
      sinceAmbient = 0;
    },
    /** @returns {boolean} fire an ambient shell this frame */
    step(dt, rng) {
      sinceTouch += dt;
      if (sinceTouch < idleS) return false;
      sinceAmbient += dt;
      if (sinceAmbient < nextGap) return false;
      sinceAmbient = 0;
      nextGap = minGapS + rng() * (maxGapS - minGapS);
      return true;
    },
    get idle() {
      return sinceTouch >= idleS;
    },
  };
}
