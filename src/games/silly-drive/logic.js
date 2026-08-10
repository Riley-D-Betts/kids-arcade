// Silly Drive's pure logic.
//
// Two rules carry this game.
//
// EXACTLY ONE POINTER STEERS: the most recent pointerdown inside the steering
// surface. A palm, a thumb gripping the bezel, or a finger the child simply
// left on the glass all otherwise satisfy "held and stationary", and the car
// pins to one shoulder for the entire session while the child's other finger
// does nothing. That is worse than losing, because nothing explains it.
//
// THE COLLISION SET IS EMPTY. Props are placed strictly outside the drivable
// band, and with no input at all the car drives itself down the centreline and
// still collects centreline stars. There is no way to fail and no way to stop.

export const KNOBS = {
  speed: [6, 8.5, 11, 13.5, 16],
  /** Two sine components; larger means a twistier road. */
  curveAmplitude: [
    [0.6, 0.3],
    [1.4, 0.7],
    [2.4, 1.2],
    [3.4, 1.7],
    [4.5, 2.2],
  ],
  /** How much the game steers for the child. Zero at the top. */
  steerAssist: [0.55, 0.42, 0.28, 0.14, 0],
  roadWidth: [14, 12.5, 11, 9.5, 8],
  starCollectRadius: [2.4, 2.1, 1.8, 1.45, 1.1],
  /** How far off the centreline stars are allowed to sit. */
  starSpread: [0, 0.15, 0.3, 0.45, 0.6],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.speed.length - 1));
  return {
    speed: KNOBS.speed[i],
    curveAmplitude: KNOBS.curveAmplitude[i],
    steerAssist: KNOBS.steerAssist[i],
    roadWidth: KNOBS.roadWidth[i],
    starCollectRadius: KNOBS.starCollectRadius[i],
    starSpread: KNOBS.starSpread[i],
  };
}

/** Steering only responds below this fraction of screen height from the top. */
export const STEER_SURFACE_TOP = 0.22;
/** Pixels of drag for full lock. */
export const STEER_RANGE_PX = 110;
export const STEER_DEADZONE_PX = 12;
/** The held-side fallback only applies for this long after a pointer lands. */
export const HELD_FALLBACK_S = 4;
/** ...and only if it landed in the outer third of the screen. */
export const HELD_OUTER_FRACTION = 1 / 3;
/** Stars needed before the silly event fires. */
export const JAR_CAPACITY = 6;

/** The road's centreline at distance s. Pure, so the band can be asserted. */
export function centreX(s, [a1, a2]) {
  return a1 * Math.sin(s * 0.055) + a2 * Math.sin(s * 0.021 + 1.7);
}

/**
 * The steering controller.
 *
 * Only ONE pointer is ever in charge, and it is always the most recent one to
 * land in the steering surface. It re-anchors on every new press, and steer
 * eases back to zero when it lifts.
 */
export function createSteering({ knobs } = {}) {
  let pointerId = null;
  let anchorX = 0;
  let downAt = 0;
  let landedOuter = false;
  let raw = 0;
  let current = 0;

  return {
    get pointerId() {
      return pointerId;
    },
    get steer() {
      return current;
    },

    /** @returns {boolean} whether this pointer took control */
    press(id, x, y, layout, nowS) {
      if (y < layout.h * STEER_SURFACE_TOP) return false; // above the surface
      // The newest press always wins. Claiming by arrival order is what lets a
      // resting palm hold the wheel for the whole session.
      pointerId = id;
      anchorX = x;
      downAt = nowS;
      landedOuter =
        x < layout.w * HELD_OUTER_FRACTION || x > layout.w * (1 - HELD_OUTER_FRACTION);
      raw = 0;
      return true;
    },

    move(id, x) {
      if (id !== pointerId) return;
      const dx = x - anchorX;
      const mag = Math.max(0, Math.abs(dx) - STEER_DEADZONE_PX) / STEER_RANGE_PX;
      raw = Math.sign(dx) * Math.min(1, mag) ** 1.4;
    },

    release(id) {
      if (id !== pointerId) return;
      pointerId = null;
      raw = 0;
    },

    /**
     * @param {number} dt
     * @param {number} nowS
     * @param {{x:number}} [held] the controlling pointer's current position
     * @param {object} [layout]
     */
    tick(dt, nowS, held, layout) {
      let target = raw;

      // Held-side fallback, for children who press rather than drag. Scoped
      // hard: only the controlling pointer, only in its first few seconds,
      // only if it landed in the outer third. Anything looser and a resting
      // thumb steers the car into the shoulder forever.
      if (
        pointerId !== null &&
        raw === 0 &&
        held &&
        layout &&
        landedOuter &&
        nowS - downAt < HELD_FALLBACK_S
      ) {
        target = held.x < layout.w / 2 ? -0.45 : 0.45;
      }

      const k = Math.min(1, dt * (pointerId === null ? 1.8 : 9));
      current += (target - current) * k;
      // Snap to a hard zero rather than decaying asymptotically. A residual
      // 0.003 of steer is imperceptible per frame but never stops, so the car
      // drifts for the rest of the session after the child lets go.
      if (pointerId === null && Math.abs(current) < 0.01) current = 0;
      return current;
    },

    reset() {
      pointerId = null;
      raw = 0;
      current = 0;
    },
  };
}

/**
 * Where the car ends up laterally, including the self-driving assist and the
 * soft shoulder clamp.
 *
 * @returns {{x:number, onShoulder:boolean}}
 */
export function stepCar(x, dt, userSteer, roadCentre, knobs) {
  // The assist pulls toward the centreline. At level 0 it is strong enough
  // that a child who never touches the screen still drives the road.
  const assist = (roadCentre - x) * knobs.steerAssist;
  const steer = userSteer * 9 + assist * 3;
  let next = x + steer * dt;

  const limit = knobs.roadWidth / 2 - 1.2;
  const offset = next - roadCentre;
  let onShoulder = false;
  if (Math.abs(offset) > limit) {
    onShoulder = true;
    // A spring, not a wall. The car never stops and never crashes.
    next = roadCentre + Math.sign(offset) * (limit + (Math.abs(offset) - limit) * 0.35);
  }
  return { x: next, onShoulder };
}

/** Prop placement, strictly outside the drivable band. */
export function propOffset(hash, knobs) {
  const side = hash % 2 === 0 ? -1 : 1;
  const clearance = knobs.roadWidth / 2 + 1.6;
  return side * (clearance + (hash % 7) * 0.8);
}

/** The star jar. Fills, triggers the silly event, empties. */
export function createJar({ capacity = JAR_CAPACITY } = {}) {
  let held = 0;
  return {
    get held() {
      return held;
    },
    get fraction() {
      return held / capacity;
    },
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
