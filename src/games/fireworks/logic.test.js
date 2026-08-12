import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  PATTERNS,
  PATTERN_NAMES,
  SPEED_FROM_LENGTH,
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

  it('a chrysanthemum is two rings at two speeds, not one thick one', () => {
    // The gap between the shells is the whole effect. If the two radii ever
    // drift together this renders as a slightly fat `ring` and the pattern
    // stops being worth its place in the pool.
    const vs = PATTERNS.chrysanthemum(300, rng());
    const lengths = vs.map((v) => Math.hypot(v.x, v.y, v.z));
    const inner = lengths.filter((l) => l < 0.7);
    const outer = lengths.filter((l) => l > 0.9);
    expect(inner.length + outer.length).toBe(vs.length);
    expect(inner.length).toBeGreaterThan(vs.length * 0.4);
    expect(outer.length).toBeGreaterThan(vs.length * 0.4);
    // Both rings are round: no spoke is left without a partner opposite it.
    for (const sign of [1, -1]) {
      expect(vs.some((v) => Math.sign(v.x) === sign)).toBe(true);
      expect(vs.some((v) => Math.sign(v.y) === sign)).toBe(true);
    }
  });

  it('a comet sprays one way and trails behind itself', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const vs = PATTERNS.comet(200, createRng(seed));
      const dirs = vs.map((v) => {
        const l = Math.hypot(v.x, v.y, v.z) || 1;
        return { x: v.x / l, y: v.y / l, z: v.z / l };
      });
      // Tight cone: every particle points within a few degrees of the first.
      const head = dirs[dirs.length - 1];
      for (const d of dirs) {
        expect(d.x * head.x + d.y * head.y + d.z * head.z).toBeGreaterThan(0.9);
      }
      // Upward, so the tail hangs over the skyline rather than into it.
      expect(vs.every((v) => v.y > 0)).toBe(true);
      // A long tail: the slowest particle is a fraction of the fastest.
      const lengths = vs.map((v) => Math.hypot(v.x, v.y, v.z));
      expect(Math.max(...lengths)).toBeGreaterThan(Math.min(...lengths) * 3);
    }
  });

  it('only the patterns that need it carry speed in their lengths', () => {
    // Everything else is normalised by the particle system, so a stray entry
    // here would silently do nothing while looking like it tuned something.
    for (const name of SPEED_FROM_LENGTH) {
      expect(PATTERN_NAMES, name).toContain(name);
    }
    expect(SPEED_FROM_LENGTH.has('sphere')).toBe(false);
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
    for (const name of ['willow', 'palm', 'chrysanthemum', 'comet']) {
      expect(early.has(name), name).toBe(false);
    }

    const late = new Set();
    for (let i = 0; i < 400; i++) late.add(pickPattern(1, r));
    expect(late.size).toBeGreaterThan(2);
    // Every pattern is reachable at full engagement — one that is never picked
    // is dead weight the frame budget still pays for.
    for (const name of PATTERN_NAMES) expect(late.has(name), name).toBe(true);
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
