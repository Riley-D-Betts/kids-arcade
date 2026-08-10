import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  KNOBS,
  knobsFor,
  isFreePaintLevel,
  POT_NAMES,
  splat,
  rybToRgb,
  valueOf,
  distance,
  generateTarget,
  isMatch,
  START_MIX,
  MIN_VALUE,
} from './logic.js';

const rng = () => createRng(41);

describe('the free-paint floor', () => {
  it('level 0 has no target at all', () => {
    // A two-year-old cannot reason about a target colour at ANY tolerance.
    // "Match this" is not a task that gets easier — it is a task they do not
    // yet have. Free painting is the game they actually play.
    expect(knobsFor(0).tolerance).toBeNull();
    expect(isFreePaintLevel(0)).toBe(true);
    expect(generateTarget(0, rng())).toBeNull();
  });

  it('every level above the floor does have a target', () => {
    for (let level = 1; level < KNOBS.tolerance.length; level++) {
      expect(isFreePaintLevel(level), `level ${level}`).toBe(false);
      expect(generateTarget(level, rng())).not.toBeNull();
    }
  });

  it('nothing can be matched while free painting', () => {
    expect(isMatch([1, 0, 0], null, null)).toBe(false);
  });
});

describe('RYB mixing', () => {
  it('blue and yellow make green, the way a child expects', () => {
    // The whole reason for RYB. In RGB this produces grey, which reads to a
    // child as the app being broken rather than as a lesson about light.
    const mixed = splat(splat(START_MIX, 'yellow'), 'blue');
    const [r, g, b] = rybToRgb(mixed);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThan(b);
  });

  it('red and yellow make orange', () => {
    const mixed = splat(splat(START_MIX, 'red'), 'yellow');
    const [r, g, b] = rybToRgb(mixed);
    expect(r).toBeGreaterThan(b);
    expect(g).toBeGreaterThan(b);
    expect(r).toBeGreaterThan(g);
  });

  it('red and blue make purple', () => {
    const mixed = splat(splat(START_MIX, 'red'), 'blue');
    const [r, g, b] = rybToRgb(mixed);
    expect(r).toBeGreaterThan(g);
    expect(b).toBeGreaterThan(g);
  });

  it('produces valid RGB for any mix', () => {
    const r = rng();
    for (let i = 0; i < 400; i++) {
      const rgb = rybToRgb([r(), r(), r()]);
      for (const c of rgb) {
        expect(Number.isFinite(c)).toBe(true);
        expect(c).toBeGreaterThanOrEqual(-0.001);
        expect(c).toBeLessThanOrEqual(1.001);
      }
    }
  });
});

describe('the mud floor', () => {
  it('mashing the darkest pots can never make sludge', () => {
    // A child mashing one pot must not be able to break the toy. Paint gets
    // richer, never muddier.
    for (const pot of POT_NAMES) {
      let mix = START_MIX;
      for (let i = 0; i < 60; i++) {
        mix = splat(mix, pot);
        expect(valueOf(mix), `${pot} after ${i}`).toBeGreaterThanOrEqual(MIN_VALUE - 0.02);
      }
    }
  });

  it('holds the floor through a random mashing session', () => {
    const r = rng();
    let mix = START_MIX;
    for (let i = 0; i < 800; i++) {
      mix = splat(mix, POT_NAMES[Math.floor(r() * POT_NAMES.length)]);
      expect(valueOf(mix)).toBeGreaterThanOrEqual(MIN_VALUE - 0.02);
    }
  });

  it('keeps every channel in range no matter what', () => {
    const r = rng();
    let mix = START_MIX;
    for (let i = 0; i < 500; i++) {
      mix = splat(mix, POT_NAMES[Math.floor(r() * POT_NAMES.length)]);
      for (const c of mix) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
  });

  it('white lightens rather than adding a fourth pigment', () => {
    const dark = splat(splat(START_MIX, 'blue'), 'blue');
    const lighter = splat(dark, 'white');
    expect(valueOf(lighter)).toBeGreaterThanOrEqual(valueOf(dark));
  });
});

describe('target reachability', () => {
  it('EVERY generated target is reachable by a real tap sequence', () => {
    // The build gate. Sampling a colour and asking the child to reach it would
    // create targets no sequence of taps can hit — an invisible fail state in
    // a game that is not supposed to have any.
    const r = rng();
    for (let level = 1; level < KNOBS.tolerance.length; level++) {
      const { tolerance } = knobsFor(level);
      for (let trial = 0; trial < 120; trial++) {
        const { mix: target, recipe } = generateTarget(level, r);

        // Replay the recipe from a blank creature.
        let replay = START_MIX;
        for (const pot of recipe) replay = splat(replay, pot);

        expect(distance(replay, target), `level ${level}`).toBeLessThanOrEqual(1e-9);
        expect(isMatch(replay, target, tolerance), `level ${level}`).toBe(true);
      }
    }
  });

  it('a brute-force search finds every target within the depth budget', () => {
    // Independent of the recipe: prove a child tapping pots can actually get
    // there, without being told the answer.
    const r = rng();
    for (let level = 1; level < KNOBS.tolerance.length; level++) {
      const knobs = knobsFor(level);
      const usable = POT_NAMES.slice(0, knobs.potCount);

      for (let trial = 0; trial < 30; trial++) {
        const { mix: target } = generateTarget(level, r);

        // Breadth-first over every tap sequence up to the depth budget + 1.
        let frontier = [START_MIX];
        let found = false;
        const maxDepth = Math.max(1, knobs.targetDepth) + 1;
        for (let depth = 0; depth < maxDepth && !found; depth++) {
          const next = [];
          for (const mix of frontier) {
            for (const pot of usable) {
              const candidate = splat(mix, pot);
              if (isMatch(candidate, target, knobs.tolerance)) {
                found = true;
                break;
              }
              next.push(candidate);
            }
            if (found) break;
          }
          frontier = next;
        }
        expect(found, `level ${level} target unreachable`).toBe(true);
      }
    }
  });

  it('never starts a recipe with white, which would be invisible', () => {
    // White on a blank creature changes nothing a child can see, so the target
    // would be indistinguishable from the start state.
    const r = rng();
    for (let level = 1; level < KNOBS.tolerance.length; level++) {
      for (let i = 0; i < 100; i++) {
        expect(generateTarget(level, r).recipe[0]).not.toBe('white');
      }
    }
  });

  it('only ever uses pots the level actually offers', () => {
    const r = rng();
    for (let level = 1; level < KNOBS.tolerance.length; level++) {
      const usable = POT_NAMES.slice(0, knobsFor(level).potCount);
      for (let i = 0; i < 80; i++) {
        for (const pot of generateTarget(level, r).recipe) {
          expect(usable, `level ${level}`).toContain(pot);
        }
      }
    }
  });
});

describe('knobs', () => {
  it('every table covers every rung', () => {
    const lengths = Object.values(KNOBS).map((t) => t.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('tolerance tightens as the ramp climbs', () => {
    const withTargets = KNOBS.tolerance.filter((t) => t !== null);
    for (let i = 1; i < withTargets.length; i++) {
      expect(withTargets[i]).toBeLessThan(withTargets[i - 1]);
    }
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-2)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.tolerance.length - 1));
  });
});
