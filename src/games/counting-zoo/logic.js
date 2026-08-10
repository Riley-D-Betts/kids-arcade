// Counting Zoo's pure logic.
//
// The decision this game hangs on: LEVEL 0 SHOWS EXACTLY ONE PLAQUE, and it is
// the correct one. Two plaques is a coin flip for a child who cannot yet map a
// numeral to a quantity, and it fires the wrong-answer path on their very
// first interaction with the game. With one plaque every tap is right, and the
// real level-0 game is the count-along: tapping each animal makes it hop,
// lights a pip, and sounds the next note up the scale.
//
// Corrections ADD attention rather than subtracting it. The correct plaque
// grows and sparkles; the others quietly shrink. Nothing dims, nothing
// disappears, and there is no wrong-answer sound — a plaque that darkens and
// vanishes is the most legible "you failed" signal a toddler knows.

export const KNOBS = {
  /** [min, max] animals in the paddock. */
  countRange: [
    [1, 2],
    [1, 3],
    [1, 4],
    [1, 5],
    [1, 5],
  ],
  /** How many plaques to offer. One means the answer is given. */
  choiceCount: [1, 2, 3, 3, 4],
  /** Minimum distance between the answer and a distractor. */
  distractorGap: [3, 2, 2, 1, 1],
  /** Dice pips under the numeral. The dot-to-numeral bridge. */
  pipsVisible: [true, true, true, true, false],
  /** 'row' is countable left to right; 'scatter' requires real subitising. */
  arrangement: ['row', 'row', 'row', 'scatter', 'scatter'],
};

export function knobsFor(level) {
  const i = Math.max(0, Math.min(level, KNOBS.choiceCount.length - 1));
  return {
    countRange: KNOBS.countRange[i],
    choiceCount: KNOBS.choiceCount[i],
    distractorGap: KNOBS.distractorGap[i],
    pipsVisible: KNOBS.pipsVisible[i],
    arrangement: KNOBS.arrangement[i],
  };
}

/** True while every tap is correct by construction. */
export function isGivenLevel(level) {
  return knobsFor(level).choiceCount === 1;
}

/** Highest count the game ever asks for in v1. */
export const MAX_COUNT = 5;

/**
 * Build a round: how many animals, and which numbers to offer.
 *
 * @returns {{answer:number, choices:number[]}} choices are in display order
 */
export function buildRound(level, rng) {
  const knobs = knobsFor(level);
  const [lo, hi] = knobs.countRange;
  const answer = lo + Math.floor(rng() * (hi - lo + 1));

  const choices = [answer];
  // Distractors are drawn from the whole legal range, never below 1 — a "0"
  // plaque is meaningless when there are visibly animals in the paddock.
  let guard = 0;
  while (choices.length < knobs.choiceCount && guard++ < 200) {
    const candidate = 1 + Math.floor(rng() * MAX_COUNT);
    if (choices.includes(candidate)) continue;
    if (Math.abs(candidate - answer) < knobs.distractorGap) continue;
    choices.push(candidate);
  }
  // If the gap rule made it impossible, relax it rather than looping forever.
  while (choices.length < knobs.choiceCount) {
    const candidate = 1 + Math.floor(rng() * MAX_COUNT);
    if (!choices.includes(candidate)) choices.push(candidate);
  }

  for (let i = choices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [choices[i], choices[j]] = [choices[j], choices[i]];
  }

  return { answer, choices, knobs };
}

/**
 * Positions for `n` animals in the paddock, in a unit box centred on origin.
 * A row is countable left to right; a scatter demands actual subitising.
 */
export function animalLayout(n, arrangement, rng) {
  const out = [];
  if (arrangement === 'row') {
    for (let i = 0; i < n; i++) {
      out.push({ x: (i - (n - 1) / 2) * 0.34, z: (rng() - 0.5) * 0.06 });
    }
    return out;
  }
  // Scatter, but rejection-sampled so two animals never overlap enough to be
  // miscounted as one.
  const MIN = 0.26;
  let guard = 0;
  while (out.length < n && guard++ < 500) {
    const p = { x: (rng() - 0.5) * 0.9, z: (rng() - 0.5) * 0.5 };
    if (out.every((q) => Math.hypot(q.x - p.x, q.z - p.z) >= MIN)) out.push(p);
  }
  while (out.length < n) out.push({ x: (out.length - (n - 1) / 2) * 0.34, z: 0 });
  return out;
}

/**
 * The count-along: tap animals one at a time to light pips and walk up the
 * scale. This is the actual game at level 0, and a hint at every level above.
 */
export function createCountAlong(total) {
  const counted = new Set();
  return {
    get counted() {
      return counted.size;
    },
    get complete() {
      return counted.size >= total;
    },
    /** @returns {number|null} the 1-based ordinal, or null if already counted */
    tap(index) {
      if (counted.has(index)) return null;
      counted.add(index);
      return counted.size;
    },
    reset() {
      counted.clear();
    },
  };
}
