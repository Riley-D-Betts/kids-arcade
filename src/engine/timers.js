// Game-time timers.
//
// setTimeout keeps counting while the app is backgrounded or the iPad is
// locked. A child who comes back after two minutes would be met with every
// queued spawn, hint and celebration firing at once. These are driven by the
// frame loop instead, so they stop when the game stops.
//
// Every handle is registered with the game's ResourcePool, so nothing survives
// a teardown.

export function createTimers(res) {
  let entries = [];
  let nextId = 1;

  res?.onDispose(() => {
    entries = [];
  });

  function add(entry) {
    entries.push(entry);
    return entry.id;
  }

  return {
    /** Run fn after `ms` of game time. */
    after(ms, fn) {
      return add({ id: nextId++, remaining: ms / 1000, fn, repeat: 0 });
    },

    /** Run fn every `ms` of game time. */
    every(ms, fn) {
      const period = ms / 1000;
      return add({ id: nextId++, remaining: period, fn, repeat: period });
    },

    cancel(id) {
      const i = entries.findIndex((e) => e.id === id);
      if (i >= 0) entries.splice(i, 1);
    },

    cancelAll() {
      entries = [];
    },

    get pending() {
      return entries.length;
    },

    /** Called once per frame by the loop with the clamped game dt. */
    tick(dt) {
      if (!entries.length) return;

      // Snapshot: a callback may add or cancel timers, and mutating the array
      // mid-iteration would skip entries.
      const due = [];
      for (const entry of entries) {
        entry.remaining -= dt;
        if (entry.remaining <= 0) due.push(entry);
      }

      for (const entry of due) {
        if (entry.repeat > 0) {
          // Carry the overshoot so a repeating timer does not drift, but never
          // fire twice in one frame — a 100ms repeat during a long frame would
          // otherwise burst.
          entry.remaining += entry.repeat;
          if (entry.remaining <= 0) entry.remaining = entry.repeat;
        } else {
          const i = entries.indexOf(entry);
          if (i >= 0) entries.splice(i, 1);
        }

        try {
          entry.fn();
        } catch (err) {
          console.error('[arcade] timer callback threw', err);
        }
      }
    },
  };
}
