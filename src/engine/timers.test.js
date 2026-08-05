import { describe, it, expect, vi } from 'vitest';
import { createTimers } from './timers.js';
import { createClock, MAX_DT } from './clock.js';
import { createTweens } from './tween.js';

describe('createTimers', () => {
  it('fires after the requested game time', () => {
    const timers = createTimers();
    let fired = 0;
    timers.after(100, () => fired++);

    timers.tick(0.05);
    expect(fired).toBe(0);
    timers.tick(0.05);
    expect(fired).toBe(1);
  });

  it('a one-shot fires exactly once', () => {
    const timers = createTimers();
    let fired = 0;
    timers.after(10, () => fired++);
    for (let i = 0; i < 10; i++) timers.tick(0.1);
    expect(fired).toBe(1);
    expect(timers.pending).toBe(0);
  });

  it('repeats on the requested period', () => {
    const timers = createTimers();
    let fired = 0;
    timers.every(100, () => fired++);
    for (let i = 0; i < 10; i++) timers.tick(0.1); // 1s of game time
    expect(fired).toBe(10);
  });

  it('a repeating timer never fires twice in one frame', () => {
    // A long frame must not produce a burst of spawns all at once.
    const timers = createTimers();
    let fired = 0;
    timers.every(10, () => fired++);
    timers.tick(1.0); // 100 periods' worth in a single frame
    expect(fired).toBe(1);
  });

  it('cancel stops a pending timer', () => {
    const timers = createTimers();
    let fired = 0;
    const id = timers.after(50, () => fired++);
    timers.cancel(id);
    timers.tick(1);
    expect(fired).toBe(0);
  });

  it('a callback can safely add a timer', () => {
    const timers = createTimers();
    const order = [];
    timers.after(10, () => {
      order.push('first');
      timers.after(10, () => order.push('second'));
    });
    timers.tick(0.02);
    timers.tick(0.02);
    expect(order).toEqual(['first', 'second']);
  });

  it('a callback can safely cancel another timer', () => {
    const timers = createTimers();
    let bFired = 0;
    let idB;
    timers.after(10, () => timers.cancel(idB));
    idB = timers.after(20, () => bFired++);
    timers.tick(0.015);
    timers.tick(0.015);
    expect(bFired).toBe(0);
  });

  it('a throwing callback does not stop the others', () => {
    const timers = createTimers();
    let fired = 0;
    timers.after(10, () => { throw new Error('boom'); });
    timers.after(10, () => fired++);

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    timers.tick(0.02);
    err.mockRestore();

    expect(fired).toBe(1);
  });

  it('is cleared when its resource pool is disposed', () => {
    const callbacks = [];
    const res = { onDispose: (fn) => callbacks.push(fn) };
    const timers = createTimers(res);
    timers.after(10, () => {});
    expect(timers.pending).toBe(1);

    callbacks.forEach((fn) => fn());
    expect(timers.pending).toBe(0);
  });
});

describe('createClock', () => {
  it('accumulates clamped time', () => {
    const clock = createClock();
    clock.advance(0.016);
    clock.advance(0.016);
    expect(clock.time).toBeCloseTo(0.032, 5);
    expect(clock.frame).toBe(2);
  });

  it('clamps a long stall so a backgrounded app does not jump', () => {
    // Two minutes locked in a bag must not integrate as two minutes of play.
    const clock = createClock();
    const dt = clock.advance(120);
    expect(dt).toBe(MAX_DT);
    expect(clock.time).toBe(MAX_DT);
  });

  it('clamps negative time', () => {
    const clock = createClock();
    expect(clock.advance(-5)).toBe(0);
  });
});

describe('createTweens', () => {
  it('interpolates from start to end and calls onDone once', () => {
    const tweens = createTweens();
    const seen = [];
    let done = 0;
    tweens.to({ from: 0, to: 10, ms: 100, ease: 'linear', onUpdate: (v) => seen.push(v), onDone: () => done++ });

    tweens.tick(0.05);
    tweens.tick(0.05);
    tweens.tick(0.05);

    expect(seen[seen.length - 1]).toBe(10);
    expect(done).toBe(1);
    expect(tweens.count).toBe(0);
  });

  it('respects a delay', () => {
    const tweens = createTweens();
    let calls = 0;
    tweens.to({ ms: 100, delay: 100, ease: 'linear', onUpdate: () => calls++ });
    tweens.tick(0.05);
    expect(calls).toBe(0);
    tweens.tick(0.1);
    expect(calls).toBeGreaterThan(0);
  });

  it('cancel stops updates and suppresses onDone', () => {
    const tweens = createTweens();
    let updates = 0;
    let done = 0;
    const handle = tweens.to({ ms: 100, onUpdate: () => updates++, onDone: () => done++ });
    tweens.tick(0.02);
    const after = updates;
    handle.cancel();
    tweens.tick(0.2);
    expect(updates).toBe(after);
    expect(done).toBe(0);
  });

  it('a throwing onUpdate removes only that tween', () => {
    const tweens = createTweens();
    let ok = 0;
    tweens.to({ ms: 50, onUpdate: () => { throw new Error('boom'); } });
    tweens.to({ ms: 50, onUpdate: () => ok++ });

    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    tweens.tick(0.01);
    tweens.tick(0.01);
    err.mockRestore();

    expect(ok).toBe(2);
  });
});
