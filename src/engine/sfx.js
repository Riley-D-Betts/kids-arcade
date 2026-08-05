// Sound recipes, as data.
//
// Each recipe is a pure function returning a PLAN — a description of voices,
// envelopes and sweeps. audio.js renders a plan onto a real AudioContext.
// Keeping them declarative is what makes the rules testable: "no not-quite
// sound ever descends", "nothing is louder than a success", "everything has
// its weight where an iPad speaker can actually reproduce it".
//
// Frequency notes for this hardware: an iPad's speakers roll off hard below
// about 200 Hz. A "deep" thud written at 80 Hz is simply inaudible on the
// device the children hold — it reads as nothing happening. Every fundamental
// here sits at 180 Hz or above and gets its weight from harmonics instead.

// A major pentatonic ladder. Every ascending run in the arcade walks up this,
// so consecutive successes always sound consonant no matter where a child is
// in a streak, and it is impossible to land on a sour interval.
export const PENTATONIC = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];

/** Peak gain of the standard success sound. Nothing may exceed this. */
export const SUCCESS_PEAK = 0.55;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * @typedef {object} Voice
 * @property {'tone'|'noise'} kind
 * @property {OscillatorType} [wave]
 * @property {[number, number]} freq  start and end Hz (equal = steady)
 * @property {number} peak            0..1
 * @property {number} attack          seconds
 * @property {number} decay           seconds
 * @property {number} [delay]         seconds before this voice starts
 * @property {{type: BiquadFilterType, freq: [number, number], q?: number}} [filter]
 */

/** Balloon pop. Short, bright, and immediately over. */
export function pop({ pitch = 1 } = {}) {
  return {
    name: 'pop',
    duration: 0.18,
    voices: [
      // The "thock" of the skin letting go.
      {
        kind: 'tone',
        wave: 'triangle',
        freq: [740 * pitch, 220 * pitch],
        peak: 0.45,
        attack: 0.002,
        decay: 0.14,
      },
      // A tick of air.
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.3,
        attack: 0.001,
        decay: 0.06,
        filter: { type: 'bandpass', freq: [2200, 900], q: 1.1 },
      },
    ],
  };
}

/** Tap on empty space. Acknowledges without pretending something happened. */
export function poof() {
  return {
    name: 'poof',
    duration: 0.22,
    voices: [
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.16,
        attack: 0.006,
        decay: 0.2,
        filter: { type: 'lowpass', freq: [1800, 420], q: 0.7 },
      },
    ],
  };
}

/**
 * One rung of the ascending ladder. `step` walks up PENTATONIC, so a streak
 * of successes rises.
 */
export function chime({ step = 0 } = {}) {
  const f = PENTATONIC[clamp(step, 0, PENTATONIC.length - 1)];
  return {
    name: 'chime',
    duration: 0.5,
    voices: [
      { kind: 'tone', wave: 'sine', freq: [f, f], peak: 0.34, attack: 0.004, decay: 0.45 },
      // An octave above at low level gives it sparkle on a small speaker
      // without adding loudness.
      {
        kind: 'tone',
        wave: 'sine',
        freq: [f * 2, f * 2],
        peak: 0.12,
        attack: 0.004,
        decay: 0.3,
      },
    ],
  };
}

/** Two-note rising celebration. The standard "you did it". */
export function success({ step = 0 } = {}) {
  const a = PENTATONIC[clamp(step, 0, PENTATONIC.length - 2)];
  const b = PENTATONIC[clamp(step + 2, 0, PENTATONIC.length - 1)];
  return {
    name: 'success',
    duration: 0.6,
    voices: [
      { kind: 'tone', wave: 'sine', freq: [a, a], peak: SUCCESS_PEAK, attack: 0.005, decay: 0.28 },
      {
        kind: 'tone',
        wave: 'sine',
        freq: [b, b],
        peak: SUCCESS_PEAK,
        attack: 0.005,
        decay: 0.36,
        delay: 0.11,
      },
      {
        kind: 'tone',
        wave: 'triangle',
        freq: [b * 2, b * 2],
        peak: 0.1,
        attack: 0.005,
        decay: 0.25,
        delay: 0.11,
      },
    ],
  };
}

/**
 * The ONLY not-quite sound in the arcade.
 *
 * Never descending, never dissonant, never louder than a success. A descending
 * interval is the most legible "you were wrong" signal a toddler knows — they
 * learn it faster than any game rule and then stop tapping to avoid producing
 * it, which is a fail state in everything but name. This is a soft, flat,
 * slightly warm nudge that says "still going" rather than "no".
 */
export function nudge() {
  const f = PENTATONIC[1];
  return {
    name: 'nudge',
    duration: 0.26,
    voices: [
      {
        kind: 'tone',
        wave: 'sine',
        freq: [f, f], // flat: not a fall, not a rise
        peak: 0.22,
        attack: 0.012,
        decay: 0.24,
        filter: { type: 'lowpass', freq: [1400, 1400], q: 0.5 },
      },
    ],
  };
}

/** Cartoon spring. Used for anything that bounces back. */
export function boing() {
  return {
    name: 'boing',
    duration: 0.34,
    voices: [
      {
        kind: 'tone',
        wave: 'triangle',
        freq: [260, 520],
        peak: 0.34,
        attack: 0.006,
        decay: 0.3,
      },
    ],
  };
}

/** Something landing in place. */
export function thud() {
  return {
    name: 'thud',
    duration: 0.24,
    voices: [
      // 190 Hz, not 60 — an iPad cannot reproduce a real thud, so this reads
      // as weight through its attack rather than its depth.
      { kind: 'tone', wave: 'sine', freq: [190, 150], peak: 0.4, attack: 0.003, decay: 0.2 },
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.18,
        attack: 0.001,
        decay: 0.07,
        filter: { type: 'lowpass', freq: [900, 300], q: 0.8 },
      },
    ],
  };
}

/** Movement past the ear. Rising: something leaving happily. */
export function whoosh() {
  return {
    name: 'whoosh',
    duration: 0.5,
    voices: [
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.2,
        attack: 0.08,
        decay: 0.4,
        filter: { type: 'bandpass', freq: [500, 2600], q: 0.9 },
      },
    ],
  };
}

/** Small bright glints. Used with particle bursts. */
export function sparkle({ step = 0 } = {}) {
  const f = PENTATONIC[clamp(step + 4, 0, PENTATONIC.length - 1)];
  return {
    name: 'sparkle',
    duration: 0.34,
    voices: [
      { kind: 'tone', wave: 'sine', freq: [f * 2, f * 2], peak: 0.16, attack: 0.002, decay: 0.18 },
      {
        kind: 'tone',
        wave: 'sine',
        freq: [f * 3, f * 3],
        peak: 0.1,
        attack: 0.002,
        decay: 0.26,
        delay: 0.05,
      },
    ],
  };
}

/** Firework rocket going up. */
export function launch() {
  return {
    name: 'launch',
    duration: 0.7,
    voices: [
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.14,
        attack: 0.04,
        decay: 0.62,
        filter: { type: 'bandpass', freq: [700, 2400], q: 3.0 },
      },
    ],
  };
}

/**
 * Firework burst. `size` scales loudness and weight.
 *
 * The first burst of a session is deliberately small: spectacle scales with
 * continued engagement, never with the first touch, so a child who taps once
 * out of curiosity is not startled by the loudest thing the app can do.
 */
export function burst({ size = 0.5 } = {}) {
  const s = clamp(size, 0, 1);
  return {
    name: 'burst',
    duration: 0.9,
    voices: [
      {
        kind: 'noise',
        freq: [0, 0],
        peak: 0.16 + 0.24 * s,
        attack: 0.004,
        decay: 0.5 + 0.3 * s,
        filter: { type: 'lowpass', freq: [2400, 380], q: 0.9 },
      },
      {
        kind: 'tone',
        wave: 'sine',
        freq: [240, 180],
        peak: 0.12 + 0.16 * s,
        attack: 0.004,
        decay: 0.28,
      },
    ],
  };
}

/** The tail of a firework. Many small taps of noise. */
export function crackle() {
  return {
    name: 'crackle',
    duration: 0.6,
    voices: Array.from({ length: 6 }, (_, i) => ({
      kind: 'noise',
      freq: [0, 0],
      peak: 0.09,
      attack: 0.001,
      decay: 0.05,
      delay: 0.06 + i * 0.075,
      filter: { type: 'highpass', freq: [2600, 2600], q: 0.7 },
    })),
  };
}

/** Big celebration. The most this arcade ever plays at once. */
export function cheer() {
  return {
    name: 'cheer',
    duration: 1.1,
    voices: [
      ...[0, 2, 4].map((step, i) => ({
        kind: 'tone',
        wave: 'sine',
        freq: [PENTATONIC[step], PENTATONIC[step]],
        peak: SUCCESS_PEAK * 0.8,
        attack: 0.006,
        decay: 0.5,
        delay: i * 0.09,
      })),
      {
        kind: 'tone',
        wave: 'triangle',
        freq: [PENTATONIC[5], PENTATONIC[7]],
        peak: 0.2,
        attack: 0.01,
        decay: 0.6,
        delay: 0.3,
      },
    ],
  };
}

export const RECIPES = {
  pop,
  poof,
  chime,
  success,
  nudge,
  boing,
  thud,
  whoosh,
  sparkle,
  launch,
  burst,
  crackle,
  cheer,
};

/** Every recipe rendered with default parameters. Used by the invariant tests. */
export function allPlans() {
  return Object.entries(RECIPES).map(([key, fn]) => ({ key, plan: fn({}) }));
}
