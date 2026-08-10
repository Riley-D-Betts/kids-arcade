// Shape Sorter's pure logic.
//
// TWO-TAP PLACEMENT IS FIRST-CLASS INPUT, not a hint and not a fallback.
// Sustained drag-to-a-target is the gesture two-year-olds fail at most: they
// lift mid-drag, re-grip, switch fingers, or drag with a knuckle. Treating the
// tap path as a rescue that appears after thirty seconds of failure is three
// times longer than a toddler will persist. Tap a shape, tap a hole, done —
// and the drag path stays untouched for children who can drag.
//
// v1 ships three shapes on one face with no box rotation. A rotating target
// plus a sustained drag is the hardest compound task in the arcade and has to
// be earned; rotation is a v2 knob.

export const SHAPES = ['circle', 'square', 'triangle'];

export const KNOBS = {
  /** How many holes are on the face. One means every shape has one home. */
  holesOnFace: [1, 2, 3, 3],
  /** Screen-pixel radius within which a drop snaps into a hole. */
  snapPx: [140, 110, 80, 55],
  /** A colour-matched ring around each hole, so colour alone can solve it. */
  colorCue: [true, true, false, false],
  /** Seconds before the correct hole starts glowing. */
  hintDelayS: [2, 4, 6, 8],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.holesOnFace.length - 1));
  return {
    holesOnFace: KNOBS.holesOnFace[i],
    snapPx: KNOBS.snapPx[i],
    colorCue: KNOBS.colorCue[i],
    hintDelayS: KNOBS.hintDelayS[i],
  };
}

/** True while any tap on a shape sends it straight home. */
export function isGuidedLevel(level) {
  return knobsFor(level).holesOnFace === 1;
}

/**
 * The hole opening is the solid's outline scaled by this.
 *
 * Load-bearing: a hole exactly the size of its shape means a shape can miss by
 * a fraction of a unit and be rejected for reasons invisible to a child. At
 * 1.12 the shape always physically fits, so the only question is whether it is
 * the right hole.
 */
export const HOLE_SCALE = 1.12;

/**
 * Escalating help for a child who is stuck.
 *
 * Every stage ADDS something. Nothing is ever taken away, and the round always
 * terminates in success — there is no state in which a shape cannot be placed.
 */
export const HINT_STAGES = [
  { at: 0, stage: 'none' },
  { at: 1, stage: 'glow' }, // the right hole pulses
  { at: 20, stage: 'magnet' }, // a halo; a drop anywhere near snaps in
  { at: 30, stage: 'drift' }, // the shape drifts home on its own
];

/**
 * @param {number} stuckS seconds since this shape became the active one
 * @param {number} hintDelayS from the level knobs
 */
export function hintStage(stuckS, hintDelayS) {
  if (stuckS < hintDelayS) return 'none';
  if (stuckS < 20) return 'glow';
  if (stuckS < 30) return 'magnet';
  return 'drift';
}

/**
 * Build a round: which shapes are loose, and which holes are on the face.
 * Every loose shape always has a hole, or the round could not be finished.
 */
export function buildRound(level, rng) {
  const knobs = knobsFor(level);
  const holes = [];
  const pool = [...SHAPES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  for (let i = 0; i < knobs.holesOnFace; i++) holes.push(pool[i]);

  // Loose shapes are exactly the holes, shuffled. Never a shape with no home.
  const loose = [...holes];
  for (let i = loose.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [loose[i], loose[j]] = [loose[j], loose[i]];
  }

  return { holes, loose, knobs };
}

/**
 * Which hole a drop lands in.
 *
 * At a guided level there is only one hole, so any drop within reach goes home
 * regardless of distance ordering — the child cannot be wrong.
 *
 * @param {{x:number,y:number}} point screen space
 * @param {{shape:string, x:number, y:number}[]} holes screen space
 * @param {number} snapPx
 * @param {boolean} magnet whether the magnet hint is active
 */
export function holeAt(point, holes, snapPx, magnet = false) {
  const reach = magnet ? snapPx * 2.5 : snapPx;
  let best = null;
  let bestD = reach;
  for (const hole of holes) {
    const d = Math.hypot(hole.x - point.x, hole.y - point.y);
    if (d < bestD) {
      bestD = d;
      best = hole;
    }
  }
  return best;
}
