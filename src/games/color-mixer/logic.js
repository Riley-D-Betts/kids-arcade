// Color Mixer's pure logic.
//
// Level 0 is FREE PAINTING with no target at all. A two-year-old cannot reason
// about a target colour at any tolerance — "match this" is not a task that
// gets easier, it is a task they do not yet have. Free painting is the game
// they actually play, using the same art and the same code path, and the
// target appears from level 1.
//
// Mixing happens in RYB pigment space, not RGB. A child who puts blue on
// yellow expects green; RGB gives them grey, and that reads as the app being
// broken rather than as a lesson about additive light.
//
// A TARGET IS ONLY EVER PRODUCED BY SIMULATING A LEGAL TAP SEQUENCE. Sampling
// a colour and asking the child to reach it would create targets that no
// sequence of taps can hit — an invisible fail state in a game that is not
// supposed to have any. The reachability test is a build gate.

/** The pots. No black in v1: it can only ever make things worse. */
export const POTS = {
  red: [1, 0, 0],
  yellow: [0, 1, 0],
  blue: [0, 0, 1],
  white: [0, 0, 0], // handled specially — lightens without adding pigment
};

export const POT_NAMES = ['red', 'yellow', 'blue', 'white'];

/** Each splat moves the mix this far toward the pot's pigment. */
export const SPLAT_STRENGTH = 0.4;

/** Value is never allowed below this, so mashing can never muddy the toy. */
export const MIN_VALUE = 0.35;

/** Splats before the creature comes alive and dances. */
export const SPLATS_TO_DANCE = 4;

export const KNOBS = {
  /** null means free painting: no target, no goal, no wrong answer. */
  tolerance: [null, 0.34, 0.26, 0.2, 0.15],
  /** How many pots are offered. */
  potCount: [3, 3, 4, 4, 4],
  /** How many splats the generated target takes to reach. */
  targetDepth: [0, 1, 2, 2, 3],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.tolerance.length - 1));
  return {
    tolerance: KNOBS.tolerance[i],
    potCount: KNOBS.potCount[i],
    targetDepth: KNOBS.targetDepth[i],
  };
}

/** True while there is nothing to match and nothing to get wrong. */
export function isFreePaintLevel(level) {
  return knobsFor(level).tolerance === null;
}

/**
 * Gossett-Chen RYB to RGB, via trilinear interpolation of the eight corners.
 * This is what makes blue + yellow = green, the way every three-year-old
 * expects and every RGB blend refuses to.
 */
const RYB_CORNERS = [
  [1, 1, 1], // 000 white
  [0.163, 0.373, 0.6], // 001 blue
  [1, 1, 0], // 010 yellow
  [0, 0.66, 0.2], // 011 green
  [1, 0, 0], // 100 red
  [0.5, 0, 0.5], // 101 purple
  [1, 0.5, 0], // 110 orange
  [0.2, 0.094, 0.0], // 111 black
];

export function rybToRgb([r, y, b]) {
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const w = (1 - r) * (1 - y) * (1 - b) * RYB_CORNERS[0][c];
    const bl = (1 - r) * (1 - y) * b * RYB_CORNERS[1][c];
    const ye = (1 - r) * y * (1 - b) * RYB_CORNERS[2][c];
    const gr = (1 - r) * y * b * RYB_CORNERS[3][c];
    const re = r * (1 - y) * (1 - b) * RYB_CORNERS[4][c];
    const pu = r * (1 - y) * b * RYB_CORNERS[5][c];
    const or = r * y * (1 - b) * RYB_CORNERS[6][c];
    const bk = r * y * b * RYB_CORNERS[7][c];
    out[c] = w + bl + ye + gr + re + pu + or + bk;
  }
  return out;
}

/** Perceived lightness of an RYB mix, 0..1. */
export function valueOf(ryb) {
  const [r, g, b] = rybToRgb(ryb);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Apply one splat.
 *
 * White lightens by pulling every channel toward zero pigment rather than
 * adding a fourth. Value is clamped afterwards so a child mashing the darkest
 * pot can never turn the creature into brown sludge — paint gets richer, never
 * muddier.
 */
export function splat(mix, potName) {
  const next = [...mix];
  if (potName === 'white') {
    for (let i = 0; i < 3; i++) next[i] = next[i] * (1 - SPLAT_STRENGTH);
  } else {
    const pot = POTS[potName];
    for (let i = 0; i < 3; i++) next[i] += (pot[i] - next[i]) * SPLAT_STRENGTH;
  }

  // Clamp the floor by bleeding pigment back out, so the result stays a colour
  // a child would call by name.
  let guard = 0;
  while (valueOf(next) < MIN_VALUE && guard++ < 40) {
    for (let i = 0; i < 3; i++) next[i] *= 0.88;
  }

  return next.map((v) => Math.min(1, Math.max(0, v)));
}

/** Distance between two mixes, in the space the child perceives. */
export function distance(a, b) {
  const [ar, ag, ab] = rybToRgb(a);
  const [br, bg, bb] = rybToRgb(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

export const START_MIX = [0, 0, 0];

/**
 * Generate a target by SIMULATING a legal tap sequence.
 *
 * This is the only way a target is ever produced. Sampling a colour and asking
 * the child to reach it would create targets no sequence of taps can hit —
 * an invisible fail state in a game with no fail states. The reachability test
 * is a build gate, not a nicety.
 *
 * @returns {{mix:number[], recipe:string[]}}
 */
export function generateTarget(level, rng, pots = POT_NAMES) {
  const knobs = knobsFor(level);
  if (knobs.tolerance === null) return null;

  const usable = pots.slice(0, knobs.potCount);
  let mix = START_MIX;
  const recipe = [];
  for (let i = 0; i < Math.max(1, knobs.targetDepth); i++) {
    // Never white as the first splat: on a blank creature it changes nothing
    // visible, so the target would be indistinguishable from the start state.
    const choices = i === 0 ? usable.filter((p) => p !== 'white') : usable;
    const pot = choices[Math.floor(rng() * choices.length)];
    recipe.push(pot);
    mix = splat(mix, pot);
  }
  return { mix, recipe };
}

/** Has the child matched the target closely enough? */
export function isMatch(mix, target, tolerance) {
  if (target === null || tolerance === null) return false;
  return distance(mix, target) <= tolerance;
}
