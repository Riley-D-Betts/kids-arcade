// DOM binding for pointer-core, plus per-game scopes.
//
// Games never touch this directly — they get a scope from ctx.input, and the
// scope is disposed with the game so a stale handler can never fire into a
// torn-down scene.

import { createPointerCore } from './pointer-core.js';

const EVENT_TYPES = ['press', 'move', 'tap', 'dragstart', 'drag', 'dragend', 'cancel', 'resting'];

export function createInput({ target, layout }) {
  const core = createPointerCore();

  /** @type {Set<object>} */
  const scopes = new Set();
  let gateHandler = null;
  let gateProgressHandler = null;
  let enabled = true;

  // Pointer ids whose down landed on shell chrome. Their whole gesture is
  // withheld from games — otherwise a child dragging out of the home button
  // would start a drag in the game underneath.
  const chromeOwned = new Set();

  function inChrome(x, y) {
    const r = layout.chromeRect;
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  core.onEvent((event) => {
    if (event.type === 'gate') {
      gateHandler?.();
      return;
    }
    if (event.type === 'gate-progress') {
      gateProgressHandler?.(event.progress);
      return;
    }
    if (event.type === 'gate-cancel') {
      gateProgressHandler?.(0);
      return;
    }

    if (chromeOwned.has(event.id)) {
      if (event.type === 'tap' || event.type === 'dragend' || event.type === 'cancel') {
        chromeOwned.delete(event.id);
      }
      return;
    }

    for (const scope of scopes) {
      if (!scope.enabled) continue;
      const handlers = scope.handlers[event.type];
      if (!handlers) continue;
      for (const fn of handlers) {
        try {
          fn(event);
        } catch (err) {
          console.error(`[arcade] input handler (${event.type}) threw`, err);
        }
      }
    }
  });

  // Pointer Events cover touch, mouse and pencil uniformly, and give a stable
  // pointerId per contact — which is what the multi-touch rules need.
  // setPointerCapture throws NotFoundError when the pointer is no longer
  // active — a genuine race when a finger lifts between event dispatch and
  // this handler running, and guaranteed for synthetic events. An exception
  // here would abort the handler before core.down() ever runs, silently
  // dropping every contact after the first. Capture is an optimisation; the
  // pointer must be registered either way.
  function capture(id) {
    try {
      target.setPointerCapture?.(id);
    } catch {
      /* pointer already gone, or synthetic */
    }
  }

  function release(id) {
    try {
      target.releasePointerCapture?.(id);
    } catch {
      /* never captured */
    }
  }

  function onDown(e) {
    if (!enabled) return;
    // Capture so a finger that slides off the canvas keeps reporting. Without
    // this, dragging past the edge silently ends the gesture.
    capture(e.pointerId);
    if (inChrome(e.clientX, e.clientY)) chromeOwned.add(e.pointerId);
    core.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  }

  function onMove(e) {
    if (!enabled) return;
    // getCoalescedEvents gives every sample the OS captured between frames.
    // On a 120Hz iPad that is the difference between a smooth net path and a
    // visibly polygonal one.
    const samples = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const s of samples.length ? samples : [e]) {
      core.move(e.pointerId, s.clientX, s.clientY, s.timeStamp || e.timeStamp);
    }
  }

  function onUp(e) {
    if (!enabled) return;
    release(e.pointerId);
    core.up(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  }

  function onCancel(e) {
    if (!enabled) return;
    core.cancel(e.pointerId, e.timeStamp);
  }

  target.addEventListener('pointerdown', onDown);
  target.addEventListener('pointermove', onMove);
  target.addEventListener('pointerup', onUp);
  target.addEventListener('pointercancel', onCancel);

  // A backgrounded app never receives pointerup, so without this a contact
  // stays "down" forever and the drag lock is held by a finger that is no
  // longer on the glass.
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') core.reset(performance.now());
  };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    core,

    /**
     * A per-game handle. Registered with the game's ResourcePool, so it is
     * torn down automatically and cannot fire into a disposed scene.
     */
    scope(res, name = 'game') {
      const scope = { name, enabled: true, handlers: {} };
      for (const type of EVENT_TYPES) scope.handlers[type] = new Set();
      scopes.add(scope);

      const api = {
        name,
        /** Zero-latency, fires on contact. Use for anything that cannot be wrong. */
        onPress: (fn) => (scope.handlers.press.add(fn), api),
        onMove: (fn) => (scope.handlers.move.add(fn), api),
        /** Fires on release without a drag. Use where something is committed. */
        onTap: (fn) => (scope.handlers.tap.add(fn), api),
        onDragStart: (fn) => (scope.handlers.dragstart.add(fn), api),
        onDrag: (fn) => (scope.handlers.drag.add(fn), api),
        onDragEnd: (fn) => (scope.handlers.dragend.add(fn), api),
        onCancel: (fn) => (scope.handlers.cancel.add(fn), api),
        /** A contact was reclassified as a palm or forearm. */
        onResting: (fn) => (scope.handlers.resting.add(fn), api),
        setEnabled(value) {
          scope.enabled = value;
        },
        dispose() {
          scopes.delete(scope);
        },
      };

      res?.onDispose(() => api.dispose());
      return api;
    },

    /** Three stationary contacts held together. See pointer-core. */
    onParentGate(fn) {
      gateHandler = fn;
    },
    onParentGateProgress(fn) {
      gateProgressHandler = fn;
    },

    /** Called once per frame; drives resting detection and the gate. */
    tick(nowMs) {
      core.tick(nowMs);
    },

    setEnabled(value) {
      enabled = value;
      if (!value) core.reset(performance.now());
    },

    dispose() {
      target.removeEventListener('pointerdown', onDown);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('visibilitychange', onVisibility);
      scopes.clear();
    },
  };
}
