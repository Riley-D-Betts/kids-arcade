// The disposal ledger.
//
// The kids switch games dozens of times without a page reload, so a leak of a
// few geometries per launch turns into a jetsammed WebContent process on a
// 4 GB iPad within a session. Every disposable a game creates goes through
// here, and teardown becomes mechanical rather than a code-review convention.
//
// Deliberately not clever: no WeakRef, no FinalizationRegistry. GPU resources
// are freed by an explicit dispose() call, and the garbage collector has no
// idea they exist.

/**
 * @param {string} tag  usually the game id; shows up in leak warnings
 */
export function createResourcePool(tag = 'anon') {
  const disposables = new Set();
  const listeners = [];
  const callbacks = [];
  let disposed = false;

  function track(item) {
    if (disposed) {
      // Creating a resource after teardown means something outlived its game —
      // a stray timer or a promise that resolved late. Dispose it immediately
      // rather than leaking it, and say so.
      console.warn(`[arcade] ${tag}: resource created after disposal; disposing immediately`);
      item?.dispose?.();
      return item;
    }
    if (item?.dispose) disposables.add(item);
    return item;
  }

  return {
    tag,

    /** Track a geometry. Returns it, so it can wrap a constructor call. */
    geo: track,
    /** Track a material. */
    mat: track,
    /** Track a texture or render target. */
    tex: track,
    /** Track anything else with a dispose() method. */
    own: track,

    /**
     * Add an event listener that is removed at teardown. Returns an off()
     * function for the rare case a game needs to remove it early.
     */
    listener(target, type, fn, options) {
      target.addEventListener(type, fn, options);
      const off = () => {
        target.removeEventListener(type, fn, options);
        const i = listeners.findIndex((l) => l.off === off);
        if (i >= 0) listeners.splice(i, 1);
      };
      listeners.push({ off });
      return off;
    },

    /** Run fn at teardown. Used for cancelling tweens, timers, audio loops. */
    onDispose(fn) {
      if (disposed) {
        fn();
        return;
      }
      callbacks.push(fn);
    },

    /** How many GPU objects this pool is holding. Used by the leak test. */
    get size() {
      return disposables.size;
    },

    get disposed() {
      return disposed;
    },

    /**
     * Idempotent. A callback that throws must never abort the rest — a single
     * bad dispose() would otherwise strand every resource after it in the set.
     */
    disposeAll() {
      if (disposed) return;
      disposed = true;

      for (const { off } of [...listeners]) {
        try {
          off();
        } catch (err) {
          console.warn(`[arcade] ${tag}: listener removal threw`, err);
        }
      }
      listeners.length = 0;

      // Callbacks before disposables: a tween cancelling itself may still
      // touch a material, and that material must not be disposed yet.
      for (const fn of callbacks) {
        try {
          fn();
        } catch (err) {
          console.warn(`[arcade] ${tag}: dispose callback threw`, err);
        }
      }
      callbacks.length = 0;

      for (const item of disposables) {
        try {
          item.dispose();
        } catch (err) {
          console.warn(`[arcade] ${tag}: dispose threw`, err);
        }
      }
      disposables.clear();
    },
  };
}
