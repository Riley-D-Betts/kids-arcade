import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  KNOBS,
  knobsFor,
  isGivenLevel,
  buildRound,
  animalLayout,
  createCountAlong,
  MAX_COUNT,
} from './logic.js';

const rng = () => createRng(23);

describe('the level-0 floor', () => {
  it('offers exactly ONE plaque, and it is the answer', () => {
    // Two plaques is a coin flip for a child who cannot yet map a numeral to a
    // quantity, and it fires the wrong-answer path on their very first
    // interaction with the game.
    expect(knobsFor(0).choiceCount).toBe(1);
    expect(isGivenLevel(0)).toBe(true);

    const r = rng();
    for (let i = 0; i < 50; i++) {
      const round = buildRound(0, r);
      expect(round.choices).toEqual([round.answer]);
    }
  });

  it('asks for very small counts at the floor', () => {
    expect(knobsFor(0).countRange).toEqual([1, 2]);
  });

  it('no level above the floor gives the answer away', () => {
    for (let level = 1; level < KNOBS.choiceCount.length; level++) {
      expect(isGivenLevel(level), `level ${level}`).toBe(false);
    }
  });
});

describe('knobs', () => {
  it('every table covers every rung', () => {
    const lengths = Object.values(KNOBS).map((t) => t.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('gets harder in the right direction', () => {
    const easy = knobsFor(0);
    const hard = knobsFor(4);
    expect(hard.choiceCount).toBeGreaterThan(easy.choiceCount);
    expect(hard.countRange[1]).toBeGreaterThan(easy.countRange[1]);
    // Distractors get closer to the answer, which is harder.
    expect(hard.distractorGap).toBeLessThanOrEqual(easy.distractorGap);
  });

  it('keeps the pips until the very top rung', () => {
    // The dot-to-numeral bridge IS the ramp. Removing pips early makes the
    // game unanswerable for a child who cannot yet read a numeral.
    expect(knobsFor(0).pipsVisible).toBe(true);
    expect(knobsFor(3).pipsVisible).toBe(true);
    expect(knobsFor(4).pipsVisible).toBe(false);
  });

  it('starts countable and only later demands subitising', () => {
    expect(knobsFor(0).arrangement).toBe('row');
    expect(knobsFor(4).arrangement).toBe('scatter');
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-4)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.choiceCount.length - 1));
  });
});

describe('round building', () => {
  it('always includes the answer among the choices', () => {
    const r = rng();
    for (let level = 0; level < 5; level++) {
      for (let i = 0; i < 60; i++) {
        const round = buildRound(level, r);
        expect(round.choices, `level ${level}`).toContain(round.answer);
      }
    }
  });

  it('offers exactly the requested number of choices', () => {
    const r = rng();
    for (let level = 0; level < 5; level++) {
      const want = knobsFor(level).choiceCount;
      for (let i = 0; i < 40; i++) {
        expect(buildRound(level, r).choices).toHaveLength(want);
      }
    }
  });

  it('never repeats a choice', () => {
    const r = rng();
    for (let level = 0; level < 5; level++) {
      for (let i = 0; i < 60; i++) {
        const { choices } = buildRound(level, r);
        expect(new Set(choices).size).toBe(choices.length);
      }
    }
  });

  it('never offers zero, which is meaningless with animals on screen', () => {
    const r = rng();
    for (let level = 0; level < 5; level++) {
      for (let i = 0; i < 80; i++) {
        for (const c of buildRound(level, r).choices) {
          expect(c).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });

  it('keeps every count inside what v1 can draw', () => {
    const r = rng();
    for (let level = 0; level < 5; level++) {
      for (let i = 0; i < 80; i++) {
        const { answer, choices } = buildRound(level, r);
        expect(answer).toBeGreaterThanOrEqual(1);
        expect(answer).toBeLessThanOrEqual(MAX_COUNT);
        for (const c of choices) expect(c).toBeLessThanOrEqual(MAX_COUNT);
      }
    }
  });

  it('terminates even when the distractor gap cannot be satisfied', () => {
    // At the top rung with four choices and a max count of five, the gap rule
    // is sometimes impossible. It must relax rather than loop forever.
    const r = rng();
    for (let i = 0; i < 200; i++) {
      const round = buildRound(4, r);
      expect(round.choices).toHaveLength(4);
    }
  });
});

describe('animal layout', () => {
  it('places exactly the requested number', () => {
    const r = rng();
    for (const arrangement of ['row', 'scatter']) {
      for (let n = 1; n <= MAX_COUNT; n++) {
        expect(animalLayout(n, arrangement, r), `${arrangement} ${n}`).toHaveLength(n);
      }
    }
  });

  it('a row reads left to right', () => {
    const xs = animalLayout(5, 'row', rng()).map((p) => p.x);
    const sorted = [...xs].sort((a, b) => a - b);
    expect(xs).toEqual(sorted);
  });

  it('a scatter never overlaps two animals into one', () => {
    // Two animals close enough to read as one makes the question unanswerable
    // and the child wrong through no fault of theirs.
    const r = rng();
    for (let trial = 0; trial < 60; trial++) {
      const spots = animalLayout(MAX_COUNT, 'scatter', r);
      for (let i = 0; i < spots.length; i++) {
        for (let j = i + 1; j < spots.length; j++) {
          const d = Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z);
          expect(d).toBeGreaterThanOrEqual(0.25);
        }
      }
    }
  });
});

describe('count-along', () => {
  it('counts each animal once, in tap order', () => {
    const c = createCountAlong(3);
    expect(c.tap(2)).toBe(1);
    expect(c.tap(0)).toBe(2);
    expect(c.tap(1)).toBe(3);
    expect(c.complete).toBe(true);
  });

  it('returns null for an animal already counted', () => {
    const c = createCountAlong(3);
    c.tap(0);
    expect(c.tap(0)).toBeNull();
    expect(c.counted).toBe(1);
  });

  it('is not complete until every animal is counted', () => {
    const c = createCountAlong(4);
    c.tap(0);
    c.tap(1);
    expect(c.complete).toBe(false);
  });

  it('resets', () => {
    const c = createCountAlong(2);
    c.tap(0);
    c.reset();
    expect(c.counted).toBe(0);
    expect(c.tap(0)).toBe(1);
  });
});
