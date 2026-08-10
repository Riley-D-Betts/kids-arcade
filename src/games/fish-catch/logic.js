// Fish Catch's pure logic.
//
// The load-bearing decision: THE NET HOOP SITS ABOVE THE FINGER, not under it.
// On a tablet the hand covers a disc roughly the size of the hoop, so a net
// centred on the touch point is a net the child cannot see — and the youngest
// children, who hold their whole hand over the glass, occlude it worst. The
// hoop is offset up by 1.2 hoop-radii with the handle pointing back down at
// the finger, and the catch test uses the offset position.

export const KNOBS = {
  fishSpeed: [0.6, 1.1, 1.6, 2.1, 2.6],
  fishCount: [3, 4, 6, 7, 9],
  catchRadius: [1.6, 1.35, 1.1, 0.9, 0.7],
  /** How hard fish dodge an approaching net. */
  evasion: [0, 0, 0.25, 0.5, 0.8],
  /** Seconds the net lags behind the finger. Zero is exact tracking. */
  netLag: [0, 0.05, 0.09, 0.14, 0.18],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.fishSpeed.length - 1));
  return {
    fishSpeed: KNOBS.fishSpeed[i],
    fishCount: KNOBS.fishCount[i],
    catchRadius: KNOBS.catchRadius[i],
    evasion: KNOBS.evasion[i],
    netLag: KNOBS.netLag[i],
  };
}

/** How far above the touch point the hoop centre sits, in hoop radii. */
export const HOOP_OFFSET_RADII = 1.2;

/** Fish caught before the bucket tips over and gives them all back. */
export const BUCKET_CAPACITY = 6;

/** A tap without a drag briefly widens the catch radius by this much. */
export const LUNGE_MULTIPLIER = 1.5;

/** How close the net must get before a pufferfish inflates. */
export const PUFF_DISTANCE = 2;

export const SPECIES = ['goldfish', 'guppy', 'angelfish', 'pufferfish'];

/**
 * Where the hoop centre should be, given a touch point and hoop radius.
 * Pure so the offset rule can be asserted rather than eyeballed.
 */
export function hoopCentre(touchX, touchY, hoopRadius) {
  return { x: touchX, y: touchY + hoopRadius * HOOP_OFFSET_RADII };
}

/**
 * Swim state for one fish, as plain data.
 * Fish bounce inside a box and optionally flee an approaching net.
 */
export function stepFish(fish, dt, bounds, knobs, net) {
  let { x, y, vx, vy } = fish;

  if (knobs.evasion > 0 && net) {
    const dx = x - net.x;
    const dy = y - net.y;
    const d = Math.hypot(dx, dy);
    // Only flee a net that is genuinely close, or the whole tank drifts to the
    // corners and a two-year-old can never reach anything.
    if (d > 0.001 && d < knobs.catchRadius * 3) {
      const push = (knobs.evasion * (1 - d / (knobs.catchRadius * 3))) / d;
      vx += dx * push * dt * 12;
      vy += dy * push * dt * 12;
    }
  }

  x += vx * dt;
  y += vy * dt;

  // Reflect off the walls, and clamp so a fish shoved by evasion can never
  // escape the tank entirely.
  if (x < bounds.minX) {
    x = bounds.minX;
    vx = Math.abs(vx);
  } else if (x > bounds.maxX) {
    x = bounds.maxX;
    vx = -Math.abs(vx);
  }
  if (y < bounds.minY) {
    y = bounds.minY;
    vy = Math.abs(vy);
  } else if (y > bounds.maxY) {
    y = bounds.maxY;
    vy = -Math.abs(vy);
  }

  // Keep speed near the level's target so evasion cannot compound forever.
  const speed = Math.hypot(vx, vy) || 1;
  const target = knobs.fishSpeed;
  const k = 1 + (target / speed - 1) * Math.min(1, dt * 2);
  vx *= k;
  vy *= k;

  return { ...fish, x, y, vx, vy };
}

/** Is this fish inside the hoop? */
export function isCaught(fish, hoop, radius) {
  return Math.hypot(fish.x - hoop.x, fish.y - hoop.y) <= radius;
}

/**
 * The bucket. Fills, tips over, pours everything back, and resets.
 *
 * Endless and guilt-free on purpose: there is no score to lose and no end
 * state, just a celebration beat every six fish that hands them all back.
 */
export function createBucket({ capacity = BUCKET_CAPACITY } = {}) {
  let held = 0;
  return {
    get held() {
      return held;
    },
    get full() {
      return held >= capacity;
    },
    get fraction() {
      return held / capacity;
    },
    /** @returns {boolean} true when this fish tipped it over */
    add() {
      held++;
      if (held >= capacity) {
        held = 0;
        return true;
      }
      return false;
    },
    reset() {
      held = 0;
    },
  };
}
