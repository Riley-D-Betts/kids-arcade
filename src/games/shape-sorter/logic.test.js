import { describe, it, expect } from 'vitest';
import { createRng } from '../../engine/rng.js';
import {
  SHAPES,
  KNOBS,
  knobsFor,
  isGuidedLevel,
  buildRound,
  holeAt,
  hintStage,
  HOLE_SCALE,
} from './logic.js';

const rng = () => createRng(31);

describe('the guided floor', () => {
  it('level 0 has exactly one hole, so a shape cannot go wrong', () => {
    // Sustained drag-to-a-target is the gesture two-year-olds fail at most.
    // With one hole, picking a shape up at all completes the task.
    expect(knobsFor(0).holesOnFace).toBe(1);
    expect(isGuidedLevel(0)).toBe(true);
  });

  it('no level above the floor is guided', () => {
    for (let level = 1; level < KNOBS.holesOnFace.length; level++) {
      expect(isGuidedLevel(level), `level ${level}`).toBe(false);
    }
  });

  it('the floor has the most generous snap radius', () => {
    expect(knobsFor(0).snapPx).toBe(Math.max(...KNOBS.snapPx));
  });
});

describe('knobs', () => {
  it('every table covers every rung', () => {
    const lengths = Object.values(KNOBS).map((t) => t.length);
    expect(new Set(lengths).size).toBe(1);
  });

  it('gets harder in the right direction', () => {
    const easy = knobsFor(0);
    const hard = knobsFor(3);
    expect(hard.holesOnFace).toBeGreaterThan(easy.holesOnFace);
    expect(hard.snapPx).toBeLessThan(easy.snapPx);
    expect(hard.hintDelayS).toBeGreaterThan(easy.hintDelayS);
    expect(easy.colorCue).toBe(true);
    expect(hard.colorCue).toBe(false);
  });

  it('never asks for more holes than there are shapes', () => {
    for (const n of KNOBS.holesOnFace) {
      expect(n).toBeLessThanOrEqual(SHAPES.length);
    }
  });

  it('clamps levels outside the table', () => {
    expect(knobsFor(-2)).toEqual(knobsFor(0));
    expect(knobsFor(99)).toEqual(knobsFor(KNOBS.holesOnFace.length - 1));
  });
});

describe('round building', () => {
  it('every loose shape always has a hole to go in', () => {
    // A shape with no home is a round the child can never finish.
    const r = rng();
    for (let level = 0; level < KNOBS.holesOnFace.length; level++) {
      for (let i = 0; i < 80; i++) {
        const round = buildRound(level, r);
        for (const shape of round.loose) {
          expect(round.holes, `level ${level}`).toContain(shape);
        }
      }
    }
  });

  it('has exactly as many shapes as holes', () => {
    const r = rng();
    for (let level = 0; level < KNOBS.holesOnFace.length; level++) {
      const round = buildRound(level, r);
      expect(round.loose).toHaveLength(round.holes.length);
      expect(round.holes).toHaveLength(knobsFor(level).holesOnFace);
    }
  });

  it('never duplicates a hole', () => {
    const r = rng();
    for (let i = 0; i < 100; i++) {
      const { holes } = buildRound(3, r);
      expect(new Set(holes).size).toBe(holes.length);
    }
  });

  it('only ever uses known shapes', () => {
    const r = rng();
    for (let level = 0; level < KNOBS.holesOnFace.length; level++) {
      const { holes, loose } = buildRound(level, r);
      for (const s of [...holes, ...loose]) expect(SHAPES).toContain(s);
    }
  });
});

describe('the hole opening', () => {
  it('is larger than the shape, so a fit can never fail geometrically', () => {
    // A hole exactly the size of its shape means a child can miss by a
    // fraction of a unit and be rejected for reasons they cannot see.
    expect(HOLE_SCALE).toBeGreaterThan(1);
  });
});

describe('hole hit testing', () => {
  const holes = [
    { shape: 'circle', x: 100, y: 100 },
    { shape: 'square', x: 400, y: 100 },
  ];

  it('picks the nearest hole within reach', () => {
    expect(holeAt({ x: 120, y: 110 }, holes, 100).shape).toBe('circle');
    expect(holeAt({ x: 380, y: 90 }, holes, 100).shape).toBe('square');
  });

  it('returns nothing when the drop is out of reach', () => {
    expect(holeAt({ x: 250, y: 600 }, holes, 60)).toBeNull();
  });

  it('the magnet hint genuinely extends the reach', () => {
    const far = { x: 250, y: 100 };
    expect(holeAt(far, holes, 80)).toBeNull();
    expect(holeAt(far, holes, 80, true)).not.toBeNull();
  });

  it('handles an empty hole list', () => {
    expect(holeAt({ x: 0, y: 0 }, [], 100)).toBeNull();
  });
});

describe('escalating hints', () => {
  it('stays out of the way until the level delay passes', () => {
    expect(hintStage(0, 4)).toBe('none');
    expect(hintStage(3.9, 4)).toBe('none');
  });

  it('escalates: glow, then magnet, then the shape walks itself home', () => {
    // Every stage ADDS something. Nothing is taken away, and the round always
    // terminates in success — there is no state a child can be stuck in.
    expect(hintStage(5, 4)).toBe('glow');
    expect(hintStage(21, 4)).toBe('magnet');
    expect(hintStage(31, 4)).toBe('drift');
  });

  it('reaches the last resort no matter how patient the level is', () => {
    for (const delay of KNOBS.hintDelayS) {
      expect(hintStage(45, delay)).toBe('drift');
    }
  });

  it('is monotonic', () => {
    const order = ['none', 'glow', 'magnet', 'drift'];
    let last = 0;
    for (let s = 0; s < 40; s += 0.5) {
      const idx = order.indexOf(hintStage(s, 4));
      expect(idx).toBeGreaterThanOrEqual(last);
      last = idx;
    }
  });
});
