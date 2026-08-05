// Automatic quality tiering from measured frame cost.
//
// Measures WORK — the time spent inside the frame callback updating and
// submitting draw calls — not the interval between frames. That distinction is
// the whole design:
//
// The loop paces to 60fps, so on any device with headroom the frame interval
// sits at ~16.7ms regardless of how much is spare. Judging by interval would
// mean headroom is undetectable and a 120Hz iPad running a deliberately capped
// 60fps looks like it is missing its budget by 2x. Work time is independent of
// pacing and is the thing a quality tier can actually change.

export const TIERS = {
  HIGH: {
    name: 'HIGH',
    shadows: true,
    shadowMapSize: 1024,
    antialias: true,
    decor: true, // reflections, star fields, background props
    particleBudget: 1200,
    dprCap: 2,
    segments: 1, // multiplier on geometry segment counts
  },
  MEDIUM: {
    name: 'MEDIUM',
    shadows: true,
    shadowMapSize: 512,
    antialias: true,
    decor: true,
    particleBudget: 700,
    dprCap: 2,
    segments: 0.75,
  },
  LOW: {
    name: 'LOW',
    // Blob shadows (a soft dark ellipse under each object) replace real shadow
    // mapping here. They read as intentional art, not as a downgrade.
    shadows: false,
    shadowMapSize: 0,
    antialias: false,
    decor: false,
    particleBudget: 300,
    dprCap: 1.5,
    segments: 0.5,
  },
};

const ORDER = ['LOW', 'MEDIUM', 'HIGH'];

// One 60fps frame. Browser compositing, input handling and paint all have to
// fit in here too, so our own work must stay well under it.
export const FRAME_BUDGET_MS = 1000 / 60;

// Demote above this, promote below that. The gap between them is the
// hysteresis that stops oscillation.
const DEMOTE_MS = FRAME_BUDGET_MS * 0.66; // ~11.0ms
const PROMOTE_MS = FRAME_BUDGET_MS * 0.36; // ~6.0ms

// A single frame longer than this is a GC pause or a suspend, not render cost.
// Deliberately generous: an earlier 250ms cut meant a genuinely slow tablet
// rendering at 2fps was classified as "stalling" and never demoted at all.
const STALL_MS = 1000;

const WINDOW = 60;

export function createQuality({ onChange } = {}) {
  let tier = TIERS.HIGH;
  let locked = false;
  let median = 0;

  const window_ = [];
  let sinceChange = 0;

  function apply(next, reason) {
    if (next.name === tier.name) return;
    tier = next;
    sinceChange = 0;
    window_.length = 0;
    onChange?.(tier, reason);
  }

  return {
    get tier() {
      return tier;
    },
    get locked() {
      return locked;
    },
    /** Median work per frame in ms. Shown in the debug HUD. */
    get workMs() {
      return median;
    },

    /** Parent-menu override. Stops all automatic adjustment. */
    lock(name) {
      locked = true;
      apply(TIERS[name] ?? TIERS.HIGH, 'locked');
    },
    unlock() {
      locked = false;
    },

    /**
     * A frozen view handed to a game at create() time. Frozen for that game's
     * lifetime on purpose: a tier change mid-game must not resize a shadow map
     * or re-allocate a particle pool underneath running code. The next game
     * picks up the new tier.
     */
    view() {
      const t = tier;
      return Object.freeze({
        tier: t.name,
        shadows: t.shadows,
        decor: t.decor,
        particleBudget: t.particleBudget,
        /** Scale a geometry segment count for this tier. Never below 3. */
        seg: (n) => Math.max(3, Math.round(n * t.segments)),
      });
    },

    /**
     * @param {number} workMs time spent inside the frame callback
     */
    sample(workMs) {
      if (locked) return;
      if (workMs > STALL_MS) return;

      window_.push(workMs);
      if (window_.length > WINDOW) window_.shift();
      sinceChange++;

      if (window_.length < WINDOW || sinceChange < WINDOW) return;

      // Median, not mean — one hitch should not demote a smooth session.
      const sorted = [...window_].sort((a, b) => a - b);
      median = sorted[Math.floor(sorted.length / 2)];

      const index = ORDER.indexOf(tier.name);

      if (median > DEMOTE_MS && index > 0) {
        apply(TIERS[ORDER[index - 1]], `work ${median.toFixed(1)}ms > ${DEMOTE_MS.toFixed(1)}ms`);
        return;
      }

      if (median < PROMOTE_MS && index < ORDER.length - 1) {
        apply(TIERS[ORDER[index + 1]], `work ${median.toFixed(1)}ms, headroom`);
      }
    },
  };
}
