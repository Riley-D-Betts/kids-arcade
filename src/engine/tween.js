// A ~70-line tween runner on game time.
//
// Not GSAP: this project's animation needs are squash, pop, drift and settle
// on a handful of objects per frame, all driven by the same clamped dt the
// rest of the engine uses. A timeline library would be a dependency, a second
// time source, and a second thing to pause.

export const EASING = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => t * (2 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  // Overshoots then settles — the workhorse for anything a child popped,
  // flipped or picked up.
  outBack: (t) => {
    const c = 1.70158;
    return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
  },
  outElastic: (t) => {
    if (t === 0 || t === 1) return t;
    return 2 ** (-10 * t) * Math.sin(((t * 10 - 0.75) * (2 * Math.PI)) / 3) + 1;
  },
  outBounce: (t) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

export function createTweens(res) {
  let active = [];

  res?.onDispose(() => {
    active = [];
  });

  return {
    /**
     * @param {object} opts
     * @param {number} opts.from
     * @param {number} opts.to
     * @param {number} opts.ms          duration in game-time milliseconds
     * @param {(v:number)=>void} opts.onUpdate
     * @param {()=>void} [opts.onDone]
     * @param {keyof EASING|((t:number)=>number)} [opts.ease]
     * @param {number} [opts.delay]     game-time ms before it starts
     */
    to({ from = 0, to = 1, ms, onUpdate, onDone, ease = 'outCubic', delay = 0 }) {
      const fn = typeof ease === 'function' ? ease : (EASING[ease] ?? EASING.outCubic);
      const entry = {
        t: -delay / 1000,
        dur: Math.max(ms, 1) / 1000,
        from,
        to,
        fn,
        onUpdate,
        onDone,
        cancelled: false,
      };
      active.push(entry);
      return {
        cancel() {
          entry.cancelled = true;
        },
      };
    },

    get count() {
      return active.length;
    },

    cancelAll() {
      active = [];
    },

    tick(dt) {
      if (!active.length) return;

      const done = [];
      for (const e of active) {
        if (e.cancelled) {
          done.push(e);
          continue;
        }
        e.t += dt;
        if (e.t < 0) continue; // still delayed

        const p = Math.min(e.t / e.dur, 1);
        try {
          e.onUpdate(e.from + (e.to - e.from) * e.fn(p));
        } catch (err) {
          console.error('[arcade] tween onUpdate threw', err);
          done.push(e);
          continue;
        }
        if (p >= 1) done.push(e);
      }

      if (done.length) {
        active = active.filter((e) => !done.includes(e));
        for (const e of done) {
          if (e.cancelled) continue;
          try {
            e.onDone?.();
          } catch (err) {
            console.error('[arcade] tween onDone threw', err);
          }
        }
      }
    },
  };
}
