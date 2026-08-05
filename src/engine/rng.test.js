import { describe, it, expect } from 'vitest';
import { createRng } from './rng.js';

describe('createRng', () => {
  it('is deterministic for a given seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    const left = Array.from({ length: 50 }, () => a());
    const right = Array.from({ length: 50 }, () => b());
    expect(left).toEqual(right);
  });

  it('different seeds diverge', () => {
    const a = createRng(1);
    const b = createRng(2);
    expect(a()).not.toBe(b());
  });

  it('stays in [0, 1)', () => {
    const rng = createRng(7);
    for (let i = 0; i < 5000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('is roughly uniform', () => {
    // Not a rigorous statistical test — just enough to catch a generator that
    // has collapsed to a narrow band or a constant.
    const rng = createRng(99);
    const buckets = new Array(10).fill(0);
    const n = 20000;
    for (let i = 0; i < n; i++) buckets[Math.floor(rng() * 10)]++;
    for (const count of buckets) {
      expect(count).toBeGreaterThan(n / 10 - n / 40);
      expect(count).toBeLessThan(n / 10 + n / 40);
    }
  });

  it('int() stays in range', () => {
    const rng = createRng(3);
    for (let i = 0; i < 1000; i++) {
      const v = rng.int(5);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(5);
    }
  });

  it('between() is inclusive at both ends', () => {
    const rng = createRng(11);
    const seen = new Set();
    for (let i = 0; i < 2000; i++) seen.add(rng.between(2, 5));
    expect([...seen].sort()).toEqual([2, 3, 4, 5]);
  });

  it('range() stays within bounds', () => {
    const rng = createRng(5);
    for (let i = 0; i < 1000; i++) {
      const v = rng.range(-3, 7);
      expect(v).toBeGreaterThanOrEqual(-3);
      expect(v).toBeLessThan(7);
    }
  });

  it('shuffle permutes without losing or duplicating elements', () => {
    const rng = createRng(13);
    const source = Array.from({ length: 40 }, (_, i) => i);
    const shuffled = rng.shuffle([...source]);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(source);
    expect(shuffled).not.toEqual(source);
  });

  it('shuffle returns the same array instance', () => {
    const rng = createRng(1);
    const arr = [1, 2, 3];
    expect(rng.shuffle(arr)).toBe(arr);
  });

  it('shuffle handles empty and single-element arrays', () => {
    const rng = createRng(1);
    expect(rng.shuffle([])).toEqual([]);
    expect(rng.shuffle([9])).toEqual([9]);
  });

  it('pick returns a member of the array', () => {
    const rng = createRng(17);
    const arr = ['a', 'b', 'c'];
    for (let i = 0; i < 200; i++) expect(arr).toContain(rng.pick(arr));
  });

  it('re-seeding reproduces a sequence', () => {
    const rng = createRng(1);
    const first = [rng(), rng(), rng()];
    rng.seed(1);
    expect([rng(), rng(), rng()]).toEqual(first);
  });
});
