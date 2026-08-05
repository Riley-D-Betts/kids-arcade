// Game time.
//
// The only time source games see. It pauses with the loop, so a game that was
// backgrounded for two minutes does not resume with a two-minute dt, and a
// timer set for "3 seconds from now" means three seconds of play rather than
// three seconds of wall clock while the iPad sat locked in a bag.
//
// This is why timers.js exists too: setTimeout keeps running while the app is
// suspended, and a toddler coming back to four queued spawn events at once is
// a mess nobody can debug from a screenshot.

// A frame longer than this is treated as a stall (tab hidden, GC pause, screen
// lock) rather than real elapsed time. 50ms is two missed frames at 60fps.
const MAX_DT = 1 / 20;

export function createClock() {
  let elapsed = 0;
  let frame = 0;

  return {
    /** Accumulated game time in seconds. */
    get time() {
      return elapsed;
    },

    get frame() {
      return frame;
    },

    /**
     * @param {number} rawDt seconds since the last frame, unclamped
     * @returns {number} the clamped dt that games should integrate with
     */
    advance(rawDt) {
      const dt = Math.min(Math.max(rawDt, 0), MAX_DT);
      elapsed += dt;
      frame++;
      return dt;
    },

    reset() {
      elapsed = 0;
      frame = 0;
    },
  };
}

export { MAX_DT };
