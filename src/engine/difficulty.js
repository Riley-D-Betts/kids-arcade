// The adaptive difficulty ramp.
//
// Its job is to FIND the child's level in under a minute, not to model
// progression. Nothing persists between sessions, so a slow ramp is repaid in
// full every single time the app is opened — a five-year-old who needs five
// minutes of trivial rounds to reach their ceiling will put the tablet down
// before the game gets interesting, and will experience that every time.
//
// The asymmetry is deliberate and is the most important thing in this file.
// Over-demoting costs nothing: an easy round is still fun. Under-demoting
// costs the child the whole game. The case that drives it: the five-year-old
// maxes out Balloon Pop, hands the tablet to their two-year-old sibling
// thirty seconds later, and the toddler taps at nothing. Walking back down
// gradually would take 60-90 seconds of unbroken failure, and toddlers abandon
// a screen in about ten.

export const DEFAULTS = {
  levels: 5,
  window: 5, // rolling outcome buffer
  up: 0.8, // promote at >= this success rate
  down: 0.45, // demote at <= this (easier to trigger than `up`)
  minSamples: 3,
  fastUpBoost: 2, // first two promotions of a session jump this many rungs
  rescueStreak: 3, // consecutive struggles with no success -> straight to 0
  stallMs: 12000, // game time with no success -> an automatic struggle
};

export function createDifficulty(config = {}) {
  const cfg = { ...DEFAULTS, ...config };

  let level = 0;
  let pending = null; // level to apply on the next commit()
  let promotions = 0; // how many promotions so far this session
  let sinceSuccessMs = 0;
  let struggleStreak = 0;
  const recent = []; // the working buffer: 'success' | 'struggle'
  const fastFlags = [];
  // A longer-lived record that commit() does NOT clear. The working buffer has
  // to be wiped on every level change or the evidence that triggered a
  // promotion immediately triggers the next one — but that also destroys the
  // signal the registry needs to decide whether the child was struggling when
  // they left. Different concerns, so a separate list.
  const history = [];
  const listeners = new Set();

  const clamp = (v) => Math.max(0, Math.min(cfg.levels - 1, v));

  function successRate() {
    if (!recent.length) return 1;
    return recent.filter((o) => o === 'success').length / recent.length;
  }

  function record(outcome, fast) {
    history.push(outcome);
    if (history.length > 8) history.shift();
    recent.push(outcome);
    fastFlags.push(Boolean(fast));
    if (recent.length > cfg.window) {
      recent.shift();
      fastFlags.shift();
    }
    evaluate();
  }

  function evaluate() {
    // Rescue overrides everything else. This is the sibling handoff.
    if (struggleStreak >= cfg.rescueStreak) {
      pending = 0;
      return;
    }

    // Promotion: three consecutive successes, at least two of them fast.
    // No cooldown — the ramp is trying to find a ceiling, not ration rewards.
    const last3 = recent.slice(-3);
    if (last3.length === 3 && last3.every((o) => o === 'success')) {
      const fastCount = fastFlags.slice(-3).filter(Boolean).length;
      if (fastCount >= 2) {
        // The first two promotions of a session jump two rungs, so an able
        // five-year-old reaches their ceiling in about eight outcomes rather
        // than twenty-five.
        const step = promotions < 2 ? cfg.fastUpBoost : 1;
        pending = clamp(level + step);
        return;
      }
    }

    // Demotion on a sustained poor rate.
    if (recent.length >= cfg.minSamples && successRate() <= cfg.down) {
      pending = clamp(level - 1);
    }
  }

  const api = {
    get level() {
      return level;
    },
    /** Normalised 0..1, for games that want to lerp a continuous knob. */
    get t() {
      return cfg.levels > 1 ? level / (cfg.levels - 1) : 0;
    },
    get levels() {
      return cfg.levels;
    },
    /** The level that commit() would apply, or null. Dev overlay only. */
    get pending() {
      return pending;
    },
    get config() {
      return cfg;
    },

    /**
     * The child did the thing.
     *
     * `fast` feeds promotion only. Slowness NEVER produces a struggle — a
     * child who is being careful, or distracted, or three, must not be
     * punished for taking their time.
     */
    success({ fast = true } = {}) {
      struggleStreak = 0;
      sinceSuccessMs = 0;
      record('success', fast);
    },

    /** An explicit failure event: a balloon escaped, a wrong hole, a mismatch. */
    struggle() {
      struggleStreak++;
      record('struggle', false);
    },

    /** Driven by the loop with the clamped game dt. */
    tick(dt) {
      sinceSuccessMs += dt * 1000;
      if (sinceSuccessMs >= cfg.stallMs) {
        sinceSuccessMs = 0;
        // A child staring at a screen they cannot act on produces no failure
        // events at all, so without this the ramp would never move for them.
        api.struggle();
      }
    },

    /**
     * Apply any pending change. GAMES CALL THIS AT ROUND BOUNDARIES.
     *
     * A level change must never resize a balloon under a finger or reshuffle a
     * board mid-flip. Games with very short rounds (Balloon Pop commits per
     * spawn) see a rescue land within about a second, which is fast enough for
     * the handoff case.
     */
    commit() {
      if (pending === null || pending === level) {
        pending = null;
        return false;
      }
      const from = level;
      const dir = pending > level ? 1 : -1;
      if (dir > 0) promotions++;
      level = pending;
      pending = null;
      // Demoting clears the history: the evidence that produced it describes
      // a harder level than the one we are now on, and keeping it would
      // immediately re-trigger.
      recent.length = 0;
      fastFlags.length = 0;
      struggleStreak = 0;
      for (const fn of listeners) fn({ level, from, dir });
      return true;
    },

    /** Interpolate a continuous knob across the ramp. */
    lerp(easy, hard) {
      return easy + (hard - easy) * api.t;
    },

    /** Index a per-level table, clamped. */
    pick(table) {
      if (!Array.isArray(table) || !table.length) return undefined;
      return table[Math.min(level, table.length - 1)];
    },

    /**
     * Never announced to the child. No sound, no visual, no "level up" — the
     * ramp must be invisible. This exists for the ?debug=1 overlay only.
     */
    on(event, fn) {
      if (event !== 'change') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** Snapshot for the registry, so re-entering a game resumes sensibly. */
    snapshot() {
      return { level, lastOutcomes: history.slice(-3) };
    },

    /** Used by the registry when re-entering a game within a session. */
    restore(startLevel) {
      level = clamp(startLevel);
      pending = null;
      recent.length = 0;
      fastFlags.length = 0;
      history.length = 0;
      struggleStreak = 0;
      sinceSuccessMs = 0;
    },
  };

  return api;
}

/**
 * A no-op used by games that opt out entirely (Fireworks). Lets a game read
 * ctx.diff unconditionally without null checks.
 */
export function nullDifficulty() {
  return {
    level: 0,
    t: 0,
    levels: 1,
    pending: null,
    config: {},
    success() {},
    struggle() {},
    tick() {},
    commit() {
      return false;
    },
    lerp: (easy) => easy,
    pick: (table) => (Array.isArray(table) ? table[0] : undefined),
    on: () => () => {},
    snapshot: () => ({ level: 0, lastOutcomes: [] }),
    restore() {},
  };
}
