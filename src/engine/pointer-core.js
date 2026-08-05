// The pointer state machine, with no DOM in it.
//
// Split out so the rules that actually matter for a 2-year-old — four fingers
// at once, a forearm on the glass, a palm that wins a drag and never lets go —
// can be tested exhaustively without a browser. input.js is the thin binding
// that feeds this real events.
//
// All coordinates are CSS pixels. All times are milliseconds from a monotonic
// clock (the caller passes them in, so tests control time exactly).

export const DEFAULTS = {
  // How far a pointer must travel before it counts as a drag rather than a
  // press. Small children are not steady; too low and every tap becomes a
  // drag, too high and a deliberate short drag is swallowed.
  dragThresholdPx: 10,

  // A contact that has been down this long without really moving is treated
  // as resting — a forearm or the heel of a hand on the glass. 2-year-olds
  // play with the iPad flat and lean on it.
  restingMs: 1500,
  restingMovePx: 8,

  // Parent gate: three stationary contacts held together.
  gateFingers: 3,
  gateMs: 1200,
  gateMovePx: 20,
  // The ring starts filling here, so the parent can see it is working rather
  // than guessing whether they are holding it right.
  gateFeedbackMs: 400,
};

export function createPointerCore(options = {}) {
  const cfg = { ...DEFAULTS, ...options };

  /** @type {Map<number, object>} */
  const pointers = new Map();
  let dragOwner = null; // pointer id currently holding the drag lock
  // -Infinity, not 0: with 0 the refractory check suppresses the very first
  // fire, because t - 0 is exactly gateMs at the moment the gate completes.
  let gateFiredAt = -Infinity;
  let gateActive = false;

  let emit = () => {};

  function makePointer(id, x, y, t) {
    return {
      id,
      x,
      y,
      startX: x,
      startY: y,
      lastX: x,
      lastY: y,
      downAt: t,
      travel: 0, // total path length, not displacement
      maxDist: 0, // furthest straight-line distance from the start
      resting: false,
      dragging: false,
    };
  }

  function dist(p) {
    return Math.hypot(p.x - p.startX, p.y - p.startY);
  }

  /** Contacts that could plausibly be part of a deliberate parent gesture. */
  function gateCandidates() {
    return [...pointers.values()].filter((p) => p.maxDist <= cfg.gateMovePx);
  }

  function releaseDrag(p, t, reason) {
    if (!p.dragging) return;
    p.dragging = false;
    if (dragOwner === p.id) dragOwner = null;
    emit({ type: 'dragend', id: p.id, x: p.x, y: p.y, t, reason });
  }

  function markResting(p, t) {
    if (p.resting) return;
    p.resting = true;
    // Losing the lock is the whole point. Without this, a forearm that jitters
    // a few pixels wins the drag, the net or the shape snaps to under the arm,
    // and the child's pointing finger does nothing at all — silently, with no
    // way out that a small child will ever discover.
    releaseDrag(p, t, 'resting');
    emit({ type: 'resting', id: p.id, x: p.x, y: p.y, t });
  }

  return {
    get config() {
      return cfg;
    },

    /** @param {(event: object) => void} fn */
    onEvent(fn) {
      emit = fn;
    },

    get activeCount() {
      return pointers.size;
    },

    get dragOwner() {
      return dragOwner;
    },

    isResting(id) {
      return pointers.get(id)?.resting ?? false;
    },

    down(id, x, y, t) {
      const p = makePointer(id, x, y, t);
      pointers.set(id, p);

      // Press is emitted immediately, with no conditions attached. Zero
      // latency matters more than correctness here: for a toddler the tap and
      // the response have to feel like one event.
      emit({ type: 'press', id, x, y, t, count: pointers.size });

      // A new contact cancels any in-flight parent gate — the parent holds
      // three fingers still, they do not add a fourth.
      if (gateActive && pointers.size > cfg.gateFingers) {
        gateActive = false;
        emit({ type: 'gate-cancel', t });
      }
    },

    move(id, x, y, t) {
      const p = pointers.get(id);
      if (!p) return;

      const dx = x - p.lastX;
      const dy = y - p.lastY;
      p.travel += Math.hypot(dx, dy);
      p.lastX = x;
      p.lastY = y;
      p.x = x;
      p.y = y;
      p.maxDist = Math.max(p.maxDist, dist(p));

      // Real movement rehabilitates a contact that had been sitting still.
      if (p.resting && p.maxDist > cfg.restingMovePx * 2) {
        p.resting = false;
      }

      emit({ type: 'move', id, x, y, t, dragging: p.dragging });

      if (p.dragging) {
        emit({ type: 'drag', id, x, y, t, dx, dy });
        return;
      }

      if (p.resting) return; // a resting contact may never claim the lock
      if (p.maxDist < cfg.dragThresholdPx) return;

      // The newest qualifying pointer takes the lock, and the previous holder
      // is released. Claiming by arrival order is what lets a palm that landed
      // first hold the drag hostage for the rest of the session.
      if (dragOwner !== null && dragOwner !== id) {
        const previous = pointers.get(dragOwner);
        if (previous) releaseDrag(previous, t, 'stolen');
      }

      dragOwner = id;
      p.dragging = true;
      emit({ type: 'dragstart', id, x, y, t, startX: p.startX, startY: p.startY });
      emit({ type: 'drag', id, x, y, t, dx, dy });
    },

    up(id, x, y, t) {
      const p = pointers.get(id);
      if (!p) return;

      p.x = x;
      p.y = y;
      p.maxDist = Math.max(p.maxDist, dist(p));

      if (p.dragging) {
        releaseDrag(p, t, 'released');
      } else {
        // A tap regardless of how long it was held, and regardless of whether
        // the contact was flagged resting.
        //
        // This deliberately differs from "a resting pointer stops emitting
        // press/tap": suppressing the tap creates a new failure where a child
        // presses a thing, holds it for two seconds the way small children do,
        // lets go, and nothing happens. That is precisely the outcome the
        // project forbids — nothing the child does is ever ignored. Resting
        // costs a contact the drag lock and nothing else.
        emit({
          type: 'tap',
          id,
          x,
          y,
          t,
          heldMs: t - p.downAt,
          wasResting: p.resting,
        });
      }

      pointers.delete(id);
      if (dragOwner === id) dragOwner = null;

      if (gateActive) {
        gateActive = false;
        emit({ type: 'gate-cancel', t });
      }
    },

    cancel(id, t) {
      const p = pointers.get(id);
      if (!p) return;
      releaseDrag(p, t, 'cancelled');
      pointers.delete(id);
      if (dragOwner === id) dragOwner = null;
      emit({ type: 'cancel', id, t });
      if (gateActive) {
        gateActive = false;
        emit({ type: 'gate-cancel', t });
      }
    },

    /** Drop everything — used when the app is backgrounded mid-touch. */
    reset(t = 0) {
      for (const p of [...pointers.values()]) {
        releaseDrag(p, t, 'reset');
        emit({ type: 'cancel', id: p.id, t });
      }
      pointers.clear();
      dragOwner = null;
      gateActive = false;
    },

    /**
     * Called once per frame. Drives the time-based rules: resting detection
     * and the parent gate.
     */
    tick(t) {
      for (const p of pointers.values()) {
        // maxDist (displacement from where the contact landed), NOT travel
        // (path length). A forearm on the glass reports a contact that jitters
        // a couple of pixels continuously: its path length grows without bound
        // while it never actually goes anywhere. Testing path length means the
        // longer an arm rests there the LESS likely it is to be detected,
        // which is precisely backwards.
        if (!p.resting && t - p.downAt >= cfg.restingMs && p.maxDist < cfg.restingMovePx) {
          markResting(p, t);
        }
      }

      // Parent gate. Deliberately has no DOM hot zone: an invisible strip
      // anywhere on screen would kill "tap anywhere on the sky", which is the
      // entire premise of two of the games. A region-based gesture would also
      // break if the parent uses Guided Access screen-region masking.
      const candidates = gateCandidates();
      if (candidates.length !== cfg.gateFingers || pointers.size !== cfg.gateFingers) {
        if (gateActive) {
          gateActive = false;
          emit({ type: 'gate-cancel', t });
        }
        return;
      }

      const heldMs = Math.min(...candidates.map((p) => t - p.downAt));

      if (heldMs >= cfg.gateMs) {
        // Refractory, so holding on does not retrigger.
        if (t - gateFiredAt > cfg.gateMs) {
          gateFiredAt = t;
          gateActive = false;
          emit({ type: 'gate', t });
        }
        return;
      }

      if (heldMs >= cfg.gateFeedbackMs) {
        gateActive = true;
        const span = cfg.gateMs - cfg.gateFeedbackMs;
        emit({
          type: 'gate-progress',
          t,
          progress: Math.min((heldMs - cfg.gateFeedbackMs) / span, 1),
        });
      }
    },
  };
}
