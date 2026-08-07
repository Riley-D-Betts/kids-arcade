import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  PATTERNS,
  PATTERN_NAMES,
  pickPattern,
  createEngagement,
  createIdleRescue,
  chargeAmount,
  chargeScale,
  CHARGE_S,
  CHARGE_MIN,
  CHARGE_MAX,
  IDLE_RESCUE_S,
} from './logic.js';

const rng = () => createRng(7);

describe('burst patterns', () => {
  it('every pattern produces exactly the requested number of particles', () => {
    // A pattern that quietly emits more than asked would blow the shared pool
    // budget and starve every other effect in the game.
    for (const name of PATTERN_NAMES) {
      for (const count of [1, 12, 300]) {
        expect(PATTERNS[name](count, rng()), `${name} @ ${count}`).toHaveLength(count);
      }
    }
  });

  it('every velocity is finite and bounded', () => {
    for (const name of PATTERN_NAMES) {
      for (const v of PATTERNS[name](200, rng())) {
        for (const axis of ['x', 'y', 'z']) {
          expect(Number.isFinite(v[axis]), `${name}.${axis}`).toBe(true);
          expect(Math.abs(v[axis]), `${name}.${axis}`).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('a sphere covers all directions rather than clumping', () => {
    // A naive random sphere clumps at the poles, which reads as a lopsided
    // burst. The golden-angle spiral is there to prevent that.
    const vs = PATTERNS.sphere(400, rng());
    const up = vs.filter((v) => v.y > 0.5).length;
    const down = vs.filter((v) => v.y < -0.5).length;
    const side = vs.filter((v) => Math.abs(v.y) <= 0.5).length;
    expect(up).toBeGreaterThan(20);
    expect(down).toBeGreaterThan(20);
    expect(side).toBeGreaterThan(up);
  });

  it('a willow droops rather than rising evenly', () => {
    const vs = PATTERNS.willow(200, rng());
    expect(vs.every((v) => v.y > -0.1)).toBe(true);
  });

  it('handles a single-particle burst without dividing by zero', () => {
    for (const name of PATTERN_NAMES) {
      const [v] = PATTERNS[name](1, rng());
      expect(Number.isFinite(v.x + v.y + v.z), name).toBe(true);
    }
  });
});

describe('engagement', () => {
  it('starts at zero, so the first burst of a session is the gentlest', () => {
    // A child who taps once out of curiosity must not be met with the loudest,
    // brightest thing the app can do. A startled two-year-old puts the tablet
    // down and does not come back to it.
    expect(createEngagement().value).toBe(0);
  });

  it('climbs with sustained play', () => {
    const e = createEngagement();
    for (let i = 0; i < 4; i++) e.touch();
    expect(e.value).toBeGreaterThan(0.4);
  });

  it('never exceeds one', () => {
    const e = createEngagement();
    for (let i = 0; i < 200; i++) e.touch();
    expect(e.value).toBe(1);
  });

  it('decays when the child stops, and never goes negative', () => {
    const e = createEngagement();
    e.touch();
    for (let i = 0; i < 1000; i++) e.tick(0.1);
    expect(e.value).toBe(0);
  });

  it('the first burst uses the simplest pattern', () => {
    expect(pickPattern(0, rng())).toBe('sphere');
  });

  it('elaborate patterns only appear once a child is clearly playing', () => {
    const r = rng();
    const early = new Set();
    for (let i = 0; i < 50; i++) early.add(pickPattern(0.4, r));
    expect(early.has('willow')).toBe(false);
    expect(early.has('palm')).toBe(false);

    const late = new Set();
    for (let i = 0; i < 200; i++) late.add(pickPattern(1, r));
    expect(late.size).toBeGreaterThan(2);
  });
});

describe('charge', () => {
  it('runs from min to max over the charge window', () => {
    expect(chargeScale(0)).toBeCloseTo(CHARGE_MIN, 5);
    expect(chargeScale(CHARGE_S)).toBeCloseTo(CHARGE_MAX, 5);
  });

  it('clamps rather than growing without bound', () => {
    // A child can and will hold a finger down for a minute.
    expect(chargeScale(600)).toBeCloseTo(CHARGE_MAX, 5);
    expect(chargeAmount(-5)).toBe(0);
  });

  it('is monotonic', () => {
    let previous = -Infinity;
    for (let s = 0; s <= CHARGE_S; s += 0.1) {
      const v = chargeScale(s);
      expect(v).toBeGreaterThanOrEqual(previous);
      previous = v;
    }
  });
});

describe('idle rescue', () => {
  it('stays quiet while the child is playing', () => {
    const r = rng();
    const idle = createIdleRescue();
    let fired = 0;
    for (let i = 0; i < 600; i++) {
      idle.touch();
      if (idle.step(0.016, r)) fired++;
    }
    expect(fired).toBe(0);
  });

  it('starts entertaining the sky once nobody has touched it', () => {
    // A static screen is how a child decides an app is finished with them.
    const r = rng();
    const idle = createIdleRescue();
    let fired = 0;
    for (let i = 0; i < 60 / 0.05; i++) if (idle.step(0.05, r)) fired++;
    expect(fired).toBeGreaterThan(5);
  });

  it('waits the full idle window before the first ambient shell', () => {
    const r = rng();
    const idle = createIdleRescue();
    let fired = 0;
    for (let i = 0; i < (IDLE_RESCUE_S - 0.5) / 0.05; i++) if (idle.step(0.05, r)) fired++;
    expect(fired).toBe(0);
  });

  it('a touch stops the ambient show immediately', () => {
    const r = rng();
    const idle = createIdleRescue();
    for (let i = 0; i < 400; i++) idle.step(0.05, r);
    expect(idle.idle).toBe(true);
    idle.touch();
    expect(idle.idle).toBe(false);
    expect(idle.step(0.05, r)).toBe(false);
  });
});
