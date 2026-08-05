// Seedable PRNG. Games use ctx.rng rather than Math.random so that a board,
// a spawn sequence or a road can be reproduced exactly in a test.
//
// mulberry32: 32-bit state, passes gjrand, about as small as a usable
// generator gets.

export function createRng(seed = 1) {
  let a = seed >>> 0;

  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** Float in [min, max). */
  rng.range = (min, max) => min + rng() * (max - min);

  /** Integer in [0, n). */
  rng.int = (n) => Math.floor(rng() * n);

  /** Integer in [min, max] inclusive — the form game code actually wants. */
  rng.between = (min, max) => min + Math.floor(rng() * (max - min + 1));

  rng.pick = (array) => array[Math.floor(rng() * array.length)];

  /** True with the given probability. */
  rng.chance = (p) => rng() < p;

  /** Fisher-Yates, in place. Returns the same array. */
  rng.shuffle = (array) => {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  };

  /** Re-seed in place, so a game can restart a round deterministically. */
  rng.seed = (next) => {
    a = next >>> 0;
  };

  return rng;
}
