import { describe, it, expect } from 'vitest';
import { createDifficulty, nullDifficulty, DEFAULTS } from './difficulty.js';

/** Run n fast successes, committing after each (games commit per round). */
function win(d, n, opts) {
  for (let i = 0; i < n; i++) {
    d.success(opts);
    d.commit();
  }
}
function lose(d, n) {
  for (let i = 0; i < n; i++) {
    d.struggle();
    d.commit();
  }
}

describe('starting state', () => {
  it('starts at the floor', () => {
    const d = createDifficulty();
    expect(d.level).toBe(0);
    expect(d.t).toBe(0);
  });

  it('level only changes inside commit()', () => {
    // A level change must never resize a balloon under a finger or reshuffle
    // a board mid-flip.
    const d = createDifficulty();
    d.success();
    d.success();
    d.success();
    expect(d.level).toBe(0);
    expect(d.pending).not.toBeNull();
    d.commit();
    expect(d.level).toBeGreaterThan(0);
  });
});

describe('finding an able child\'s ceiling quickly', () => {
  it('reaches the top in about eight outcomes', () => {
    // The ramp is trying to find a level, not ration rewards. Nothing
    // persists, so a slow climb is repaid in full every single session.
    const d = createDifficulty();
    let outcomes = 0;
    while (d.level < d.levels - 1 && outcomes < 20) {
      d.success();
      d.commit();
      outcomes++;
    }
    expect(d.level).toBe(d.levels - 1);
    expect(outcomes).toBeLessThanOrEqual(9);
  });

  it('the first two promotions jump two rungs', () => {
    const d = createDifficulty({ levels: 9 });
    win(d, 3);
    expect(d.level).toBe(DEFAULTS.fastUpBoost);
    win(d, 3);
    expect(d.level).toBe(DEFAULTS.fastUpBoost * 2);
    // Third and later promotions are single steps.
    win(d, 3);
    expect(d.level).toBe(DEFAULTS.fastUpBoost * 2 + 1);
  });

  it('slow successes still count, they just do not promote', () => {
    // Slowness must never be punished. A child being careful, distracted, or
    // simply three years old is not struggling.
    const d = createDifficulty();
    win(d, 6, { fast: false });
    expect(d.level).toBe(0);
    // ...and definitely no demotion.
    expect(d.pending).toBeNull();
  });

  it('does not climb past the top rung', () => {
    const d = createDifficulty({ levels: 3 });
    win(d, 40);
    expect(d.level).toBe(2);
    expect(d.t).toBe(1);
  });
});

describe('the sibling handoff', () => {
  it('three consecutive struggles snap straight to the floor', () => {
    // THE case this design exists for: the five-year-old maxes out a game and
    // hands the tablet to their two-year-old sibling. Walking back down one
    // rung at a time would be 60-90 seconds of unbroken failure, and toddlers
    // abandon a screen in about ten.
    const d = createDifficulty();
    win(d, 12);
    expect(d.level).toBe(d.levels - 1);

    lose(d, DEFAULTS.rescueStreak);
    expect(d.level).toBe(0);
  });

  it('a success in between resets the rescue streak', () => {
    const d = createDifficulty({ levels: 9 });
    win(d, 9);
    const high = d.level;
    lose(d, 2);
    win(d, 1);
    lose(d, 2);
    // Never hit three consecutive, so no snap to the floor.
    expect(d.level).toBeGreaterThan(0);
    expect(d.level).toBeLessThanOrEqual(high);
  });

  it('demotes gradually on a merely poor success rate', () => {
    const d = createDifficulty({ levels: 9 });
    win(d, 9);
    const before = d.level;
    // Alternating outcomes: below the 45% threshold but never three in a row.
    for (let i = 0; i < 6; i++) {
      d.struggle();
      d.commit();
      d.success();
      d.commit();
    }
    expect(d.level).toBeLessThan(before);
    expect(d.level).toBeGreaterThan(0);
  });

  it('never falls below the floor', () => {
    const d = createDifficulty();
    lose(d, 30);
    expect(d.level).toBe(0);
  });
});

describe('the stall rule', () => {
  it('a child who cannot act at all still moves the ramp', () => {
    // A child staring at a screen they cannot act on produces no failure
    // events, so without this the ramp would never move for them.
    const d = createDifficulty({ levels: 9 });
    win(d, 9);
    const before = d.level;

    // Three stall windows with nothing happening = three struggles = rescue.
    for (let i = 0; i < 3; i++) {
      d.tick(DEFAULTS.stallMs / 1000);
      d.commit();
    }
    expect(d.level).toBeLessThan(before);
    expect(d.level).toBe(0);
  });

  it('a success resets the stall timer', () => {
    const d = createDifficulty({ levels: 9 });
    win(d, 9);
    const before = d.level;
    for (let i = 0; i < 5; i++) {
      d.tick(DEFAULTS.stallMs / 1000 - 0.1);
      d.success();
      d.commit();
    }
    expect(d.level).toBeGreaterThanOrEqual(before);
  });
});

describe('knob helpers', () => {
  it('lerp walks a continuous knob across the ramp', () => {
    const d = createDifficulty({ levels: 5 });
    expect(d.lerp(90, 32)).toBe(90);
    win(d, 12);
    expect(d.lerp(90, 32)).toBe(32);
  });

  it('pick indexes a per-level table and clamps short ones', () => {
    const d = createDifficulty({ levels: 5 });
    expect(d.pick([1, 2, 3, 4, 5])).toBe(1);
    win(d, 12);
    expect(d.pick([1, 2, 3, 4, 5])).toBe(5);
    // A table shorter than the ramp clamps rather than returning undefined.
    expect(d.pick([1, 2])).toBe(2);
  });

  it('pick survives an empty or missing table', () => {
    const d = createDifficulty();
    expect(d.pick([])).toBeUndefined();
    expect(d.pick(null)).toBeUndefined();
  });
});

describe('change notification', () => {
  it('reports direction, and only on a real change', () => {
    const d = createDifficulty();
    const events = [];
    d.on('change', (e) => events.push(e));

    win(d, 3);
    expect(events).toHaveLength(1);
    expect(events[0].dir).toBe(1);

    // Committing with nothing pending must not fire.
    d.commit();
    expect(events).toHaveLength(1);

    lose(d, 3);
    expect(events[events.length - 1].dir).toBe(-1);
  });

  it('ignores unknown events without throwing', () => {
    const d = createDifficulty();
    expect(() => d.on('levelup', () => {})()).not.toThrow();
  });
});

describe('re-entering a game within a session', () => {
  it('snapshot captures the level and recent outcomes', () => {
    const d = createDifficulty({ levels: 9 });
    win(d, 6);
    const snap = d.snapshot();
    expect(snap.level).toBe(d.level);
    expect(snap.lastOutcomes.length).toBeGreaterThan(0);
  });

  it('restore clamps and clears history', () => {
    const d = createDifficulty({ levels: 5 });
    d.restore(99);
    expect(d.level).toBe(4);
    d.restore(-5);
    expect(d.level).toBe(0);
    expect(d.pending).toBeNull();
  });
});

describe('nullDifficulty', () => {
  it('is inert but has the whole shape, so games need no null checks', () => {
    const d = nullDifficulty();
    expect(() => {
      d.success();
      d.struggle();
      d.tick(1);
      d.commit();
      d.on('change', () => {})();
    }).not.toThrow();
    expect(d.level).toBe(0);
    expect(d.lerp(5, 10)).toBe(5);
    expect(d.pick([7, 8])).toBe(7);
  });
});
