import { describe, it, expect } from 'vitest';
import { RECIPES, allPlans, PENTATONIC, SUCCESS_PEAK, nudge, chime, success, burst } from './sfx.js';

// These are the rules the design commits to, enforced mechanically. Every one
// corresponds to something that would hurt a child's experience rather than
// merely sound wrong.

describe('recipe invariants', () => {
  it('every recipe produces at least one voice', () => {
    for (const { key, plan } of allPlans()) {
      expect(plan.voices.length, `${key} has no voices`).toBeGreaterThan(0);
    }
  });

  it('no recipe is louder than a success', () => {
    // A correction or an incidental noise that is louder than the reward
    // teaches the wrong thing about which outcome matters.
    for (const { key, plan } of allPlans()) {
      for (const v of plan.voices) {
        expect(v.peak, `${key} voice exceeds SUCCESS_PEAK`).toBeLessThanOrEqual(SUCCESS_PEAK);
      }
    }
  });

  it('no tone has its fundamental below what an iPad speaker can reproduce', () => {
    // An iPad rolls off hard under ~200 Hz. A "deep" 60 Hz thud is simply
    // inaudible on the device the children are holding — it reads to them as
    // nothing having happened at all.
    for (const { key, plan } of allPlans()) {
      for (const v of plan.voices) {
        if (v.kind !== 'tone') continue;
        for (const f of v.freq) {
          expect(f, `${key} has a ${f}Hz fundamental`).toBeGreaterThanOrEqual(150);
        }
      }
    }
  });

  it('every envelope is bounded and non-negative', () => {
    for (const { key, plan } of allPlans()) {
      for (const v of plan.voices) {
        expect(v.attack, `${key} attack`).toBeGreaterThan(0);
        expect(v.decay, `${key} decay`).toBeGreaterThan(0);
        expect(v.peak, `${key} peak`).toBeGreaterThan(0);
        expect(v.delay ?? 0).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('no recipe outlasts the celebration cap', () => {
    // Nothing may hold a child's attention hostage; celebrations are capped at
    // 1.2s and no sound should outlive its own animation.
    for (const { key, plan } of allPlans()) {
      expect(plan.duration, `${key} is too long`).toBeLessThanOrEqual(1.2);
    }
  });

  it('every voice finishes within its plan duration', () => {
    for (const { key, plan } of allPlans()) {
      for (const v of plan.voices) {
        const end = (v.delay ?? 0) + v.attack + v.decay;
        expect(end, `${key} voice runs past plan.duration`).toBeLessThanOrEqual(plan.duration + 0.01);
      }
    }
  });
});

describe('the not-quite sound', () => {
  it('never descends', () => {
    // A descending interval is the most legible "you were wrong" signal a
    // toddler knows. They learn it faster than any game rule and then stop
    // tapping to avoid producing it — a fail state in everything but name.
    for (const v of nudge().voices) {
      expect(v.freq[1]).toBeGreaterThanOrEqual(v.freq[0]);
    }
  });

  it('is quieter than a success', () => {
    const loudest = Math.max(...nudge().voices.map((v) => v.peak));
    expect(loudest).toBeLessThan(SUCCESS_PEAK);
  });

  it('is the only correction sound in the set', () => {
    // If a second one appears, this test should fail and force a decision
    // rather than letting a buzzer creep in.
    const names = Object.keys(RECIPES);
    const corrections = names.filter((n) => /wrong|buzz|error|fail|no/i.test(n));
    expect(corrections).toEqual([]);
  });
});

describe('the pentatonic ladder', () => {
  it('is strictly ascending', () => {
    for (let i = 1; i < PENTATONIC.length; i++) {
      expect(PENTATONIC[i]).toBeGreaterThan(PENTATONIC[i - 1]);
    }
  });

  it('contains no semitone clashes', () => {
    // The point of a pentatonic set: consecutive successes always sound
    // consonant, wherever a child is in a streak, and it is impossible to land
    // on a sour interval.
    for (let i = 1; i < PENTATONIC.length; i++) {
      const ratio = PENTATONIC[i] / PENTATONIC[i - 1];
      const semitones = Math.round(12 * Math.log2(ratio));
      expect(semitones).toBeGreaterThanOrEqual(2);
    }
  });

  it('chime walks up the ladder as the step rises', () => {
    const first = chime({ step: 0 }).voices[0].freq[0];
    const later = chime({ step: 4 }).voices[0].freq[0];
    expect(later).toBeGreaterThan(first);
  });

  it('chime clamps rather than running off the end of the ladder', () => {
    expect(() => chime({ step: 99 })).not.toThrow();
    const top = chime({ step: 99 }).voices[0].freq[0];
    expect(top).toBe(PENTATONIC[PENTATONIC.length - 1]);
  });

  it('success rises from its first note to its second', () => {
    const [a, b] = success({ step: 0 }).voices;
    expect(b.freq[0]).toBeGreaterThan(a.freq[0]);
    expect(b.delay).toBeGreaterThan(0);
  });
});

describe('firework loudness scales with engagement', () => {
  it('a small burst is quieter than a large one', () => {
    // The first burst of a session is deliberately small. Spectacle scales
    // with continued engagement, never with the first touch — a child who taps
    // once out of curiosity must not be met with the loudest thing the app
    // can do.
    const quiet = Math.max(...burst({ size: 0 }).voices.map((v) => v.peak));
    const loud = Math.max(...burst({ size: 1 }).voices.map((v) => v.peak));
    expect(quiet).toBeLessThan(loud);
  });

  it('even the largest burst respects the success ceiling', () => {
    for (const v of burst({ size: 1 }).voices) {
      expect(v.peak).toBeLessThanOrEqual(SUCCESS_PEAK);
    }
  });

  it('clamps sizes outside 0..1', () => {
    expect(() => burst({ size: -5 })).not.toThrow();
    expect(() => burst({ size: 99 })).not.toThrow();
    const huge = Math.max(...burst({ size: 99 }).voices.map((v) => v.peak));
    const one = Math.max(...burst({ size: 1 }).voices.map((v) => v.peak));
    expect(huge).toBeCloseTo(one, 6);
  });
});

describe('recipes accept their parameters without throwing', () => {
  it('every recipe runs with no arguments', () => {
    for (const [key, fn] of Object.entries(RECIPES)) {
      expect(() => fn({}), key).not.toThrow();
      expect(() => fn(), key).not.toThrow();
    }
  });
});
