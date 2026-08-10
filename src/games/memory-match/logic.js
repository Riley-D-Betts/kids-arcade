// Memory Match's pure logic.
//
// The critical decision lives here: LEVEL 0 IS ONE PAIR, and both cards show
// the same animal, so the child cannot lose. A two-year-old cannot hold a
// card's location in working memory at any grid size — a 2x2 board is not an
// easier version of that task, it is the same impossible task with fewer
// tiles. One pair turns it into "flip a thing and an animal appears", which is
// a game they can actually play, using the same art and the same code path.

/** [columns, rows] per rung. The product is always even. */
export const GRIDS = [
  [2, 1], // 1 pair  — the floor: a guaranteed win, not a memory test
  [2, 2], // 2 pairs
  [3, 2], // 3 pairs
  [4, 2], // 4 pairs
  [4, 3], // 6 pairs
  [4, 4], // 8 pairs
];

/**
 * How long a mismatched pair stays face-up.
 *
 * Floored at 1.6s at EVERY level, and deliberately not a difficulty knob.
 * Sub-second reveals are adult reaction times; shortening this does not make
 * the game harder in any way a child experiences as fair, it just means they
 * never see the card they were about to remember.
 */
export const MISMATCH_HIDE_MS = 1600;

export function gridForLevel(level) {
  const i = Math.max(0, Math.min(level, GRIDS.length - 1));
  return GRIDS[i];
}

export function pairsForLevel(level) {
  const [cols, rows] = gridForLevel(level);
  return (cols * rows) / 2;
}

/** True while the board cannot be lost — one pair, both cards identical. */
export function isFreebieLevel(level) {
  return pairsForLevel(level) === 1;
}

/**
 * Build a shuffled board.
 *
 * @param {number} level
 * @param {string[]} species available animal names
 * @param {() => number} rng
 * @returns {{cols:number, rows:number, cards:{id:number, species:string, pair:number}[]}}
 */
export function buildBoard(level, species, rng) {
  const [cols, rows] = gridForLevel(level);
  const pairs = (cols * rows) / 2;

  // Cycle through species rather than sampling, so an 8-pair board never
  // contains four identical-looking pairs by chance — which would make it a
  // much harder game than the level intends.
  const chosen = [];
  for (let i = 0; i < pairs; i++) chosen.push(species[i % species.length]);

  const cards = [];
  chosen.forEach((name, pair) => {
    cards.push({ id: cards.length, species: name, pair });
    cards.push({ id: cards.length, species: name, pair });
  });

  // Fisher-Yates.
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  cards.forEach((c, index) => {
    c.slot = index;
  });

  return { cols, rows, cards };
}

/**
 * The turn state machine.
 *
 * Taps arriving during a mismatch comparison are DROPPED rather than queued. A
 * queued tap fires after the board resets and reads to a child as the board
 * moving by itself — but a tap on a third card dismisses the mismatch
 * immediately, so an impatient child is never made to wait out the full delay.
 */
export function createTurn({ onMatch, onMismatch, onReveal } = {}) {
  let first = null;
  let second = null;
  let comparing = false;
  let matched = 0;

  return {
    get comparing() {
      return comparing;
    },
    get matchedPairs() {
      return matched;
    },
    get facing() {
      return [first, second].filter(Boolean);
    },

    /**
     * @returns {'revealed'|'match'|'mismatch'|'dismissed'|'ignored'}
     */
    flip(card) {
      if (comparing) {
        // A third card dismisses the mismatch rather than being queued.
        return 'dismissed';
      }
      if (!card || card === first) return 'ignored';

      if (!first) {
        first = card;
        onReveal?.(card);
        return 'revealed';
      }

      second = card;
      onReveal?.(card);

      if (first.pair === second.pair) {
        matched++;
        const pair = [first, second];
        first = null;
        second = null;
        onMatch?.(pair);
        return 'match';
      }

      comparing = true;
      onMismatch?.([first, second]);
      return 'mismatch';
    },

    /** Called when the mismatch delay elapses, or a third tap dismisses it. */
    resolve() {
      const pair = [first, second].filter(Boolean);
      first = null;
      second = null;
      comparing = false;
      return pair;
    },

    reset() {
      first = null;
      second = null;
      comparing = false;
      matched = 0;
    },
  };
}
