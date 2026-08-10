import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  GRIDS,
  gridForLevel,
  pairsForLevel,
  isFreebieLevel,
  buildBoard,
  createTurn,
  MISMATCH_HIDE_MS,
} from './logic.js';

const SPECIES = ['bunny', 'duck', 'cat', 'bear'];
const rng = () => createRng(11);

describe('the level-0 floor', () => {
  it('is ONE pair, not a small grid', () => {
    // The decision this whole game hangs on. A two-year-old cannot hold a
    // card's location in working memory at ANY grid size — a 2x2 board is not
    // an easier version of that task, it is the same impossible task with
    // fewer tiles. One pair makes it "flip a thing and an animal appears".
    expect(pairsForLevel(0)).toBe(1);
    expect(gridForLevel(0)).toEqual([2, 1]);
    expect(isFreebieLevel(0)).toBe(true);
  });

  it('both cards at level 0 are the same animal, so it cannot be lost', () => {
    const board = buildBoard(0, SPECIES, rng());
    expect(board.cards).toHaveLength(2);
    expect(board.cards[0].species).toBe(board.cards[1].species);
    expect(board.cards[0].pair).toBe(board.cards[1].pair);
  });

  it('no level above the floor is a freebie', () => {
    for (let level = 1; level < GRIDS.length; level++) {
      expect(isFreebieLevel(level), `level ${level}`).toBe(false);
    }
  });
});

describe('grids', () => {
  it('every grid holds an even number of cards', () => {
    for (const [cols, rows] of GRIDS) {
      expect((cols * rows) % 2, `${cols}x${rows}`).toBe(0);
    }
  });

  it('grows monotonically', () => {
    for (let i = 1; i < GRIDS.length; i++) {
      expect(pairsForLevel(i)).toBeGreaterThan(pairsForLevel(i - 1));
    }
  });

  it('clamps levels outside the table', () => {
    expect(gridForLevel(-2)).toEqual(GRIDS[0]);
    expect(gridForLevel(99)).toEqual(GRIDS[GRIDS.length - 1]);
  });

  it('tops out at 4x4', () => {
    expect(gridForLevel(GRIDS.length - 1)).toEqual([4, 4]);
  });
});

describe('board building', () => {
  it('every card has exactly one partner', () => {
    for (let level = 0; level < GRIDS.length; level++) {
      const { cards } = buildBoard(level, SPECIES, rng());
      const counts = new Map();
      for (const c of cards) counts.set(c.pair, (counts.get(c.pair) ?? 0) + 1);
      for (const [pair, n] of counts) {
        expect(n, `level ${level} pair ${pair}`).toBe(2);
      }
    }
  });

  it('fills the grid exactly', () => {
    for (let level = 0; level < GRIDS.length; level++) {
      const [cols, rows] = gridForLevel(level);
      expect(buildBoard(level, SPECIES, rng()).cards).toHaveLength(cols * rows);
    }
  });

  it('cycles species rather than sampling them', () => {
    // Sampling could deal four identical-looking pairs onto an 8-pair board by
    // chance, which is a far harder game than the level intends.
    const { cards } = buildBoard(5, SPECIES, rng());
    const used = new Set(cards.map((c) => c.species));
    expect(used.size).toBe(SPECIES.length);
  });

  it('shuffles, so the layout is not the deal order', () => {
    const { cards } = buildBoard(5, SPECIES, rng());
    const pairs = cards.map((c) => c.pair);
    const sorted = [...pairs].sort((a, b) => a - b);
    expect(pairs).not.toEqual(sorted);
  });

  it('assigns every card a slot', () => {
    const { cards } = buildBoard(3, SPECIES, rng());
    expect(cards.map((c) => c.slot).sort((a, b) => a - b)).toEqual(
      cards.map((_, i) => i),
    );
  });
});

describe('turn state machine', () => {
  const card = (pair, id) => ({ pair, id });

  it('reveals the first card, then compares the second', () => {
    const turn = createTurn();
    expect(turn.flip(card(0, 1))).toBe('revealed');
    expect(turn.flip(card(0, 2))).toBe('match');
    expect(turn.matchedPairs).toBe(1);
  });

  it('reports a mismatch and enters comparison', () => {
    const turn = createTurn();
    turn.flip(card(0, 1));
    expect(turn.flip(card(1, 2))).toBe('mismatch');
    expect(turn.comparing).toBe(true);
  });

  it('drops taps during comparison rather than queueing them', () => {
    // A queued tap firing after the board resets reads to a child as the board
    // moving by itself.
    const turn = createTurn();
    turn.flip(card(0, 1));
    turn.flip(card(1, 2));
    expect(turn.flip(card(2, 3))).toBe('dismissed');
    expect(turn.flip(card(2, 4))).toBe('dismissed');
  });

  it('resolving clears the pair and ends comparison', () => {
    const turn = createTurn();
    turn.flip(card(0, 1));
    turn.flip(card(1, 2));
    expect(turn.resolve()).toHaveLength(2);
    expect(turn.comparing).toBe(false);
    expect(turn.facing).toHaveLength(0);
  });

  it('ignores a second tap on the already-facing card', () => {
    const turn = createTurn();
    const c = card(0, 1);
    turn.flip(c);
    expect(turn.flip(c)).toBe('ignored');
  });

  it('fires callbacks with the right pairs', () => {
    const matches = [];
    const mismatches = [];
    const reveals = [];
    const turn = createTurn({
      onMatch: (p) => matches.push(p),
      onMismatch: (p) => mismatches.push(p),
      onReveal: (c) => reveals.push(c),
    });

    turn.flip(card(0, 1));
    turn.flip(card(0, 2));
    expect(matches).toHaveLength(1);
    expect(reveals).toHaveLength(2);

    turn.flip(card(1, 3));
    turn.flip(card(2, 4));
    expect(mismatches).toHaveLength(1);
  });

  it('reset clears everything', () => {
    const turn = createTurn();
    turn.flip(card(0, 1));
    turn.flip(card(0, 2));
    turn.reset();
    expect(turn.matchedPairs).toBe(0);
    expect(turn.facing).toHaveLength(0);
  });
});

describe('the mismatch reveal window', () => {
  it('is long enough for a small child to actually look', () => {
    // Sub-second reveals are adult reaction times. Shortening this does not
    // make the game harder in a way a child experiences as fair — it means
    // they never see the card they were about to remember.
    expect(MISMATCH_HIDE_MS).toBeGreaterThanOrEqual(1600);
  });
});
