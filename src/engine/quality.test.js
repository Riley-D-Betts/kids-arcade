import { describe, it, expect } from 'vitest';
import { createQuality, TIERS } from './quality.js';

/** Feed n frames of the given work cost. */
function run(q, ms, n) {
  for (let i = 0; i < n; i++) q.sample(ms);
}

describe('createQuality', () => {
  it('starts at HIGH', () => {
    expect(createQuality().tier.name).toBe('HIGH');
  });

  it('demotes when work consistently exceeds the budget', () => {
    const q = createQuality();
    run(q, 14, 200);
    expect(q.tier.name).not.toBe('HIGH');
  });

  it('does not demote when work sits comfortably inside the budget', () => {
    const q = createQuality();
    run(q, 8, 400);
    expect(q.tier.name).toBe('HIGH');
  });

  it('judges by work done, not by the paced frame interval', () => {
    // The trap this exists for: the loop paces to 60fps, so the interval is
    // ~16.7ms on every device with headroom. Sampling the interval would make
    // headroom undetectable and would read a deliberately capped 120Hz iPad as
    // missing its budget by 2x. Cheap work at any cadence must stay HIGH.
    const q = createQuality();
    run(q, 3, 400);
    expect(q.tier.name).toBe('HIGH');
    expect(q.workMs).toBeLessThan(6);
  });

  it('ignores stalls rather than treating them as render cost', () => {
    const q = createQuality();
    run(q, 8, 200);
    run(q, 5000, 50); // screen lock / GC pause
    expect(q.tier.name).toBe('HIGH');
  });

  it('climbs back when there is real headroom', () => {
    const q = createQuality();
    run(q, 14, 260);
    const dropped = q.tier.name;
    expect(dropped).not.toBe('HIGH');

    run(q, 2, 400);
    expect(q.tier.name).not.toBe(dropped);
  });

  it('does not fall below LOW', () => {
    const q = createQuality();
    run(q, 500, 2000);
    expect(q.tier.name).toBe('LOW');
  });

  it('lock() pins the tier and stops adjustment', () => {
    const q = createQuality();
    q.lock('LOW');
    run(q, 2, 1000);
    expect(q.tier.name).toBe('LOW');
    expect(q.locked).toBe(true);
  });

  it('view() is frozen so a tier change cannot mutate a running game', () => {
    const q = createQuality();
    const view = q.view();
    expect(Object.isFrozen(view)).toBe(true);
    expect(() => {
      view.particleBudget = 1;
    }).toThrow();
  });

  it('view() keeps its values when the tier changes underneath it', () => {
    // A game holds its view for its whole lifetime; a mid-game tier change
    // must not resize its particle pool or shadow maps.
    const q = createQuality();
    const view = q.view();
    const budget = view.particleBudget;
    q.lock('LOW');
    expect(view.particleBudget).toBe(budget);
    expect(q.view().particleBudget).toBe(TIERS.LOW.particleBudget);
  });

  it('seg() scales segment counts but never below 3', () => {
    const q = createQuality();
    expect(q.view().seg(32)).toBe(32);
    q.lock('LOW');
    expect(q.view().seg(32)).toBe(16);
    expect(q.view().seg(1)).toBe(3);
  });

  it('notifies on change', () => {
    const changes = [];
    const q = createQuality({ onChange: (t) => changes.push(t.name) });
    run(q, 60, 300);
    expect(changes.length).toBeGreaterThan(0);
  });
});
