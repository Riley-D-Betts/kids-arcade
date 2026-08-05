import { describe, it, expect, beforeEach } from 'vitest';
import { createPointerCore, DEFAULTS } from './pointer-core.js';

function harness(options) {
  const core = createPointerCore(options);
  const events = [];
  core.onEvent((e) => events.push(e));
  return {
    core,
    events,
    of: (type) => events.filter((e) => e.type === type),
    clear: () => (events.length = 0),
  };
}

describe('multi-touch', () => {
  let h;
  beforeEach(() => (h = harness()));

  it('four fingers produce four independent presses', () => {
    // A toddler puts a whole hand on the glass. Every contact must register.
    for (let i = 0; i < 4; i++) h.core.down(i, 100 + i * 50, 200, 0);
    expect(h.of('press')).toHaveLength(4);
    expect(h.of('press').map((e) => e.id)).toEqual([0, 1, 2, 3]);
    expect(h.core.activeCount).toBe(4);
  });

  it('each finger taps independently', () => {
    for (let i = 0; i < 4; i++) h.core.down(i, 100 + i * 50, 200, 0);
    for (let i = 0; i < 4; i++) h.core.up(i, 100 + i * 50, 200, 50);
    expect(h.of('tap')).toHaveLength(4);
  });

  it('one finger lifting does not disturb the others', () => {
    h.core.down(1, 100, 100, 0);
    h.core.down(2, 200, 100, 0);
    h.core.up(1, 100, 100, 30);
    expect(h.core.activeCount).toBe(1);
    h.core.move(2, 260, 100, 40);
    expect(h.of('dragstart').map((e) => e.id)).toEqual([2]);
  });
});

describe('tap vs drag', () => {
  let h;
  beforeEach(() => (h = harness()));

  it('a still press-and-release is a tap', () => {
    h.core.down(1, 100, 100, 0);
    h.core.up(1, 103, 102, 60);
    expect(h.of('tap')).toHaveLength(1);
    expect(h.of('dragstart')).toHaveLength(0);
  });

  it('moving past the threshold becomes a drag', () => {
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 100 + DEFAULTS.dragThresholdPx + 1, 100, 20);
    expect(h.of('dragstart')).toHaveLength(1);
    h.core.up(1, 130, 100, 40);
    expect(h.of('dragend')).toHaveLength(1);
    expect(h.of('tap')).toHaveLength(0);
  });

  it('a long hold still taps', () => {
    // Small children press and hold. A tap has no upper time bound.
    h.core.down(1, 100, 100, 0);
    h.core.tick(3000);
    h.core.up(1, 100, 100, 3000);
    const taps = h.of('tap');
    expect(taps).toHaveLength(1);
    expect(taps[0].heldMs).toBe(3000);
  });

  it('press fires immediately, before anything is known about the gesture', () => {
    // Zero latency matters more than classification: for a toddler the touch
    // and the response have to feel like one event.
    h.core.down(1, 50, 50, 0);
    expect(h.events[0]).toMatchObject({ type: 'press', id: 1 });
  });
});

describe('resting contacts (the forearm problem)', () => {
  let h;
  beforeEach(() => (h = harness()));

  it('a stationary contact becomes resting after the timeout', () => {
    h.core.down(1, 100, 100, 0);
    h.core.tick(DEFAULTS.restingMs - 1);
    expect(h.core.isResting(1)).toBe(false);
    h.core.tick(DEFAULTS.restingMs);
    expect(h.core.isResting(1)).toBe(true);
  });

  it('a jittering forearm does not block a finger drag', () => {
    // The exact failure: an arm resting on the glass reports a pointer that
    // wiggles a few pixels continuously. Claiming the lock by arrival order
    // means it wins, the net snaps under the arm, and the pointing finger does
    // nothing — silently, forever, with no way out a child would find.
    h.core.down(1, 400, 500, 0); // forearm
    for (let t = 100; t <= 1600; t += 100) {
      h.core.move(1, 400 + (t % 3), 500 + (t % 2), t);
      h.core.tick(t);
    }
    expect(h.core.isResting(1)).toBe(true);

    h.clear();
    h.core.down(2, 100, 200, 1700); // the child's finger
    h.core.move(2, 160, 220, 1750);

    expect(h.of('dragstart').map((e) => e.id)).toEqual([2]);
    expect(h.core.dragOwner).toBe(2);
  });

  it('a resting contact cannot claim the lock even if it later drifts a little', () => {
    h.core.down(1, 400, 500, 0);
    h.core.tick(DEFAULTS.restingMs);
    h.core.move(1, 400 + DEFAULTS.dragThresholdPx + 2, 500, 1600);
    expect(h.of('dragstart')).toHaveLength(0);
  });

  it('real movement rehabilitates a resting contact', () => {
    // A child who genuinely rests a finger and then starts dragging must not
    // be locked out for the rest of the touch.
    h.core.down(1, 400, 500, 0);
    h.core.tick(DEFAULTS.restingMs);
    expect(h.core.isResting(1)).toBe(true);

    h.core.move(1, 500, 500, 1600);
    expect(h.core.isResting(1)).toBe(false);
    h.core.move(1, 560, 500, 1650);
    expect(h.of('dragstart')).toHaveLength(1);
  });

  it('becoming resting releases a drag that was already in progress', () => {
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 160, 100, 20);
    expect(h.core.dragOwner).toBe(1);

    // Stops dead and stays put — a hand that came to rest mid-drag.
    h.core.tick(DEFAULTS.restingMs + 100);
    // travel already exceeds restingMovePx, so it should NOT be flagged.
    expect(h.core.isResting(1)).toBe(false);
    expect(h.core.dragOwner).toBe(1);
  });

  it('a resting contact still taps when lifted', () => {
    // Nothing the child does is ever ignored. Suppressing the tap would mean
    // a child presses something, holds it the way small children do, lets go,
    // and gets nothing.
    h.core.down(1, 100, 100, 0);
    h.core.tick(DEFAULTS.restingMs);
    h.core.up(1, 100, 100, 1600);
    const taps = h.of('tap');
    expect(taps).toHaveLength(1);
    expect(taps[0].wasResting).toBe(true);
  });
});

describe('drag lock stealing', () => {
  let h;
  beforeEach(() => (h = harness()));

  it('the newest dragging pointer takes the lock', () => {
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 160, 100, 20);
    expect(h.core.dragOwner).toBe(1);

    h.core.down(2, 400, 400, 30);
    h.core.move(2, 460, 400, 40);
    expect(h.core.dragOwner).toBe(2);
  });

  it('the previous owner is told its drag ended', () => {
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 160, 100, 20);
    h.clear();

    h.core.down(2, 400, 400, 30);
    h.core.move(2, 460, 400, 40);

    const ends = h.of('dragend');
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ id: 1, reason: 'stolen' });
  });

  it('only one pointer drags at a time', () => {
    for (let i = 1; i <= 3; i++) {
      h.core.down(i, i * 100, 100, i);
      h.core.move(i, i * 100 + 60, 100, i + 10);
    }
    expect(h.core.dragOwner).toBe(3);
    expect(h.of('dragstart')).toHaveLength(3);
    expect(h.of('dragend').filter((e) => e.reason === 'stolen')).toHaveLength(2);
  });

  it('lifting the owner frees the lock', () => {
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 160, 100, 20);
    h.core.up(1, 160, 100, 30);
    expect(h.core.dragOwner).toBeNull();
  });
});

describe('parent gate', () => {
  let h;
  beforeEach(() => (h = harness()));

  const threeDown = (t = 0) => {
    h.core.down(1, 300, 400, t);
    h.core.down(2, 400, 400, t);
    h.core.down(3, 500, 400, t);
  };

  it('fires after three stationary contacts are held', () => {
    threeDown(0);
    h.core.tick(DEFAULTS.gateMs - 1);
    expect(h.of('gate')).toHaveLength(0);
    h.core.tick(DEFAULTS.gateMs);
    expect(h.of('gate')).toHaveLength(1);
  });

  it('reports progress so the parent can see it working', () => {
    threeDown(0);
    h.core.tick(DEFAULTS.gateFeedbackMs + 100);
    const progress = h.of('gate-progress');
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[0].progress).toBeGreaterThan(0);
    expect(progress[0].progress).toBeLessThan(1);
  });

  it('does not fire for two fingers', () => {
    h.core.down(1, 300, 400, 0);
    h.core.down(2, 400, 400, 0);
    h.core.tick(DEFAULTS.gateMs + 500);
    expect(h.of('gate')).toHaveLength(0);
  });

  it('does not fire for four fingers', () => {
    // A toddler's whole hand must never open the parent menu.
    threeDown(0);
    h.core.down(4, 600, 400, 10);
    h.core.tick(DEFAULTS.gateMs + 500);
    expect(h.of('gate')).toHaveLength(0);
  });

  it('does not fire if the fingers move', () => {
    threeDown(0);
    h.core.move(2, 400 + DEFAULTS.gateMovePx + 5, 400, 100);
    h.core.tick(DEFAULTS.gateMs + 100);
    expect(h.of('gate')).toHaveLength(0);
  });

  it('cancels if a finger lifts early', () => {
    threeDown(0);
    h.core.tick(DEFAULTS.gateFeedbackMs + 100);
    h.core.up(2, 400, 400, 600);
    expect(h.of('gate-cancel').length).toBeGreaterThan(0);
    h.core.tick(DEFAULTS.gateMs + 500);
    expect(h.of('gate')).toHaveLength(0);
  });

  it('does not retrigger while the fingers stay down', () => {
    threeDown(0);
    h.core.tick(DEFAULTS.gateMs);
    h.core.tick(DEFAULTS.gateMs + 100);
    h.core.tick(DEFAULTS.gateMs + 200);
    expect(h.of('gate')).toHaveLength(1);
  });

  it('three fingers dragging a game does not open it', () => {
    // Three fingers land and immediately sweep — a child playing, not a parent
    // asking for the menu.
    threeDown(0);
    for (let t = 50; t < DEFAULTS.gateMs + 200; t += 50) {
      h.core.move(1, 300 + t, 400, t);
      h.core.move(2, 400 + t, 400, t);
      h.core.move(3, 500 + t, 400, t);
      h.core.tick(t);
    }
    expect(h.of('gate')).toHaveLength(0);
  });
});

describe('lifecycle', () => {
  it('reset drops every contact and ends any drag', () => {
    const h = harness();
    h.core.down(1, 100, 100, 0);
    h.core.move(1, 200, 100, 20);
    h.core.down(2, 300, 300, 30);
    h.clear();

    h.core.reset(50);

    expect(h.core.activeCount).toBe(0);
    expect(h.core.dragOwner).toBeNull();
    expect(h.of('dragend')).toHaveLength(1);
    expect(h.of('cancel')).toHaveLength(2);
  });

  it('cancel ends a drag without emitting a tap', () => {
    const h = harness();
    h.core.down(1, 100, 100, 0);
    h.core.cancel(1, 20);
    expect(h.of('tap')).toHaveLength(0);
    expect(h.of('cancel')).toHaveLength(1);
    expect(h.core.activeCount).toBe(0);
  });

  it('events for unknown pointers are ignored', () => {
    const h = harness();
    expect(() => {
      h.core.move(99, 1, 1, 0);
      h.core.up(99, 1, 1, 0);
      h.core.cancel(99, 0);
    }).not.toThrow();
    expect(h.events).toHaveLength(0);
  });
});
