import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  KNOBS,
  knobsFor,
  hoopCentre,
  stepFish,
  isCaught,
  createBucket,
  HOOP_OFFSET_RADII,
  BUCKET_CAPACITY,
  LUNGE_MULTIPLIER,
} from './logic.js';

const BOUNDS = { minX: -8, maxX: 8, minY: -3, maxY: 5 };

describe('the hoop offset', () => {
  it('puts the hoop ABOVE the finger, never under it', () => {
    // On a tablet the hand covers a disc about the size of the hoop, so a net
    // centred on the touch point is a net the child cannot see — and the
    // youngest children, who put their whole hand on the glass, occlude it
    // worst.
    const c = hoopCentre(3, 1, 1);
    expect(c.y).toBeGreaterThan(1);
    expect(c.x).toBe(3);
  });

  it('scales the offset with the hoop, so it holds at any size', () => {
    expect(hoopCentre(0, 0, 2).y).toBeCloseTo(2 * HOOP_OFFSET_RADII, 6);
    expect(hoopCentre(0, 0, 0.5).y).toBeCloseTo(0.5 * HOOP_OFFSET_RADII, 6);
  });

  it('offsets by more than a hoop radius, so the hand clears it', () => {
    expect(HOOP_OFFSET_RADII).toBeGreaterThan(1);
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
    expect(hard.fishSpeed).toBeGreaterThan(easy.fishSpeed);
    expect(hard.catchRadius).toBeLessThan(easy.catchRadius);
    expect(hard.evasion).toBeGreaterThan(easy.evasion);
    expect(hard.netLag).toBeGreaterThan(easy.netLag);
  });

  it('the easiest level has no evasion and no lag at all', () => {
    // A two-year-old dragging a net needs the net to be exactly where their
    // finger is and the fish to hold still enough to be caught.
    expect(knobsFor(0).evasion).toBe(0);
    expect(knobsFor(0).netLag).toBe(0);
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-1)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.fishSpeed.length - 1));
  });
});

describe('fish movement', () => {
  const knobs = knobsFor(2);

  it('stays inside the tank forever', () => {
    const rng = createRng(5);
    let fish = { x: 0, y: 0, vx: 9, vy: -7 };
    for (let i = 0; i < 4000; i++) {
      fish = stepFish(fish, 0.016, BOUNDS, knobs, null);
      expect(fish.x).toBeGreaterThanOrEqual(BOUNDS.minX - 0.001);
      expect(fish.x).toBeLessThanOrEqual(BOUNDS.maxX + 0.001);
      expect(fish.y).toBeGreaterThanOrEqual(BOUNDS.minY - 0.001);
      expect(fish.y).toBeLessThanOrEqual(BOUNDS.maxY + 0.001);
    }
  });

  it('holds near the level speed rather than accelerating away', () => {
    let fish = { x: 0, y: 0, vx: 0.05, vy: 0 };
    for (let i = 0; i < 600; i++) fish = stepFish(fish, 0.016, BOUNDS, knobs, null);
    const speed = Math.hypot(fish.vx, fish.vy);
    expect(speed).toBeGreaterThan(knobs.fishSpeed * 0.5);
    expect(speed).toBeLessThan(knobs.fishSpeed * 2);
  });

  it('evasion cannot compound into escape velocity', () => {
    // Fish that flee harder every frame end up pinned in a corner at absurd
    // speed, and the tank becomes unplayable.
    const hard = knobsFor(4);
    let fish = { x: 0, y: 0, vx: 1, vy: 0 };
    for (let i = 0; i < 3000; i++) {
      fish = stepFish(fish, 0.016, BOUNDS, hard, { x: fish.x + 0.05, y: fish.y });
      expect(Math.hypot(fish.vx, fish.vy)).toBeLessThan(hard.fishSpeed * 4);
    }
  });

  it('does not flee at all on the easiest level', () => {
    const easy = knobsFor(0);
    const start = { x: 0, y: 0, vx: easy.fishSpeed, vy: 0 };
    const withNet = stepFish(start, 0.016, BOUNDS, easy, { x: 0.2, y: 0 });
    const without = stepFish(start, 0.016, BOUNDS, easy, null);
    expect(withNet.vx).toBeCloseTo(without.vx, 9);
    expect(withNet.vy).toBeCloseTo(without.vy, 9);
  });
});

describe('catching', () => {
  it('catches a fish inside the hoop', () => {
    expect(isCaught({ x: 0.4, y: 0.2 }, { x: 0, y: 0 }, 1)).toBe(true);
  });

  it('does not catch one outside it', () => {
    expect(isCaught({ x: 3, y: 0 }, { x: 0, y: 0 }, 1)).toBe(false);
  });

  it('a lunge genuinely widens the reach', () => {
    const r = knobsFor(2).catchRadius;
    const fish = { x: r * 1.3, y: 0 };
    expect(isCaught(fish, { x: 0, y: 0 }, r)).toBe(false);
    expect(isCaught(fish, { x: 0, y: 0 }, r * LUNGE_MULTIPLIER)).toBe(true);
  });
});

describe('the bucket', () => {
  it('fills, tips over, and hands everything back', () => {
    // Endless and guilt-free: there is no score to lose and no end state, just
    // a celebration beat every six fish.
    const b = createBucket();
    for (let i = 0; i < BUCKET_CAPACITY - 1; i++) {
      expect(b.add()).toBe(false);
    }
    expect(b.add()).toBe(true);
    expect(b.held).toBe(0);
  });

  it('reports how full it is, for the visual fill', () => {
    const b = createBucket({ capacity: 4 });
    b.add();
    b.add();
    expect(b.fraction).toBeCloseTo(0.5, 6);
  });

  it('never gets stuck full', () => {
    const b = createBucket();
    for (let i = 0; i < 500; i++) b.add();
    expect(b.held).toBeLessThan(BUCKET_CAPACITY);
  });

  it('resets', () => {
    const b = createBucket();
    b.add();
    b.reset();
    expect(b.held).toBe(0);
  });
});
