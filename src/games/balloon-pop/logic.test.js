import { describe, it, expect } from 'vitest';
import {
  KNOBS,
  knobsFor,
  createSpawner,
  createLadder,
  createPopLimiter,
  POP_COOLDOWN_S,
  LADDER_WINDOW_S,
} from './logic.js';

describe('difficulty knobs', () => {
  it('every knob table covers every rung', () => {
    const lengths = Object.values(KNOBS).map((t) => t.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('gets harder in the right direction on every axis', () => {
    // A knob accidentally reversed would make the game easier as the child
    // improves, and the ramp would then oscillate forever without ever being
    // obviously broken.
    const easy = knobsFor(0);
    const hard = knobsFor(4);
    expect(hard.forgivenessPx).toBeLessThan(easy.forgivenessPx);
    expect(hard.radius).toBeLessThan(easy.radius);
    expect(hard.riseSpeed).toBeGreaterThan(easy.riseSpeed);
    expect(hard.maxConcurrent).toBeGreaterThan(easy.maxConcurrent);
    expect(hard.sway).toBeGreaterThan(easy.sway);
    expect(hard.spawnIntervalMs).toBeLessThan(easy.spawnIntervalMs);
  });

  it('is monotonic, with no bumps mid-ramp', () => {
    for (let i = 1; i < KNOBS.forgivenessPx.length; i++) {
      expect(KNOBS.forgivenessPx[i]).toBeLessThan(KNOBS.forgivenessPx[i - 1]);
      expect(KNOBS.radius[i]).toBeLessThan(KNOBS.radius[i - 1]);
      expect(KNOBS.spawnIntervalMs[i]).toBeLessThan(KNOBS.spawnIntervalMs[i - 1]);
    }
  });

  it('the easiest forgiveness radius is bigger than a toddler fingertip', () => {
    // A small child's fingertip covers roughly 40 CSS px and they cannot see
    // what is underneath it. Level 0 has to be forgiving enough that a tap
    // anywhere near a balloon works.
    expect(knobsFor(0).forgivenessPx).toBeGreaterThanOrEqual(80);
  });

  it('even the hardest level stays generous', () => {
    // This is still a game for a five-year-old, not a precision test.
    expect(knobsFor(4).forgivenessPx).toBeGreaterThanOrEqual(30);
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-3)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.radius.length - 1));
  });
});

describe('spawner', () => {
  it('always refills an empty sky immediately, ignoring the timer', () => {
    // A child looking at an empty sky has nothing to act on, and for a
    // two-year-old "nothing is happening" reads as "this is broken".
    const s = createSpawner({ knobs: knobsFor(0) });
    expect(s.step(0.016, 0)).toBe(1);
  });

  it('respects the interval when balloons are present', () => {
    const knobs = knobsFor(0);
    const s = createSpawner({ knobs });
    expect(s.step(0.1, 1)).toBe(0);
    let spawned = 0;
    for (let i = 0; i < 100; i++) spawned += s.step(0.05, 1);
    expect(spawned).toBeGreaterThan(0);
  });

  it('never exceeds the concurrency cap', () => {
    const knobs = knobsFor(0);
    const s = createSpawner({ knobs });
    for (let i = 0; i < 200; i++) {
      expect(s.step(0.1, knobs.maxConcurrent)).toBe(0);
    }
  });

  it('spawns faster at higher levels', () => {
    const count = (level) => {
      const s = createSpawner({ knobs: knobsFor(level) });
      let n = 0;
      for (let i = 0; i < 200; i++) n += s.step(0.05, 1);
      return n;
    };
    expect(count(4)).toBeGreaterThan(count(0));
  });

  it('picks up new knobs mid-game', () => {
    const s = createSpawner({ knobs: knobsFor(0) });
    s.setKnobs(knobsFor(4));
    let n = 0;
    for (let i = 0; i < 100; i++) n += s.step(0.05, 1);
    expect(n).toBeGreaterThan(0);
  });
});

describe('chime ladder', () => {
  it('walks up while pops keep coming', () => {
    const l = createLadder();
    expect(l.next(0)).toBe(0);
    expect(l.next(0.3)).toBe(1);
    expect(l.next(0.6)).toBe(2);
  });

  it('resets after a pause, so a streak has to be earned', () => {
    const l = createLadder();
    l.next(0);
    l.next(0.3);
    expect(l.next(0.3 + LADDER_WINDOW_S + 0.1)).toBe(0);
  });

  it('clamps at the top of the scale rather than running off it', () => {
    const l = createLadder({ steps: 8 });
    let step = 0;
    for (let i = 0; i < 50; i++) step = l.next(i * 0.1);
    expect(step).toBe(7);
  });
});

describe('pop limiter', () => {
  it('allows the first pop from a pointer', () => {
    const l = createPopLimiter();
    expect(l.allow(1, 0)).toBe(true);
  });

  it('rate limits a smear rather than letting it clear the sky', () => {
    // A flat hand dragged across the screen must pop balloons — a
    // pointerdown-only game goes dead for the whole stroke — but it must not
    // empty the sky in one sweep, or there is nothing left to do.
    const l = createPopLimiter();
    let allowed = 0;
    for (let i = 0; i < 100; i++) if (l.allow(1, i * 0.005)) allowed++;
    expect(allowed).toBeGreaterThan(1);
    expect(allowed).toBeLessThan(20);
  });

  it('limits each pointer independently', () => {
    // Four fingers are four separate children's-worth of intent, not one.
    const l = createPopLimiter();
    expect(l.allow(1, 0)).toBe(true);
    expect(l.allow(2, 0)).toBe(true);
    expect(l.allow(3, 0)).toBe(true);
    expect(l.allow(1, 0)).toBe(false);
  });

  it('allows again once the cooldown passes', () => {
    const l = createPopLimiter();
    l.allow(1, 0);
    expect(l.allow(1, POP_COOLDOWN_S * 0.5)).toBe(false);
    expect(l.allow(1, POP_COOLDOWN_S + 0.001)).toBe(true);
  });

  it('forgets a pointer when it lifts, so state cannot accumulate', () => {
    const l = createPopLimiter();
    for (let i = 0; i < 20; i++) {
      l.allow(i, 0);
      l.release(i);
    }
    expect(l.tracked).toBe(0);
  });
});
