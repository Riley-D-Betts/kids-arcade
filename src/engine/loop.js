// The frame loop.
//
// Uses renderer.setAnimationLoop rather than a bare requestAnimationFrame so
// it stays correct if WebXR is ever involved, and so three owns the handle.

// Cap at 60fps even on a 120Hz ProMotion iPad. Two reasons, both about the
// child rather than the hardware: sustained 120fps roughly doubles power draw
// and heats the tablet in a lap, and nothing in these games benefits — the
// motion is slow, chunky and deliberately readable.
const TARGET_FPS = 60;
const MIN_FRAME_MS = 1000 / TARGET_FPS - 1; // -1ms of slack so we do not skip every other frame

export function createLoop({ renderer, clock, quality, onFrame }) {
  let running = false;
  let last = 0;
  let accumulatedSkip = 0;

  function frame(now) {
    if (!running) return;

    const rawMs = last === 0 ? MIN_FRAME_MS : now - last;

    // Frame pacing: on a 120Hz display, render every other callback.
    if (rawMs + accumulatedSkip < MIN_FRAME_MS) {
      accumulatedSkip += rawMs;
      last = now;
      return;
    }
    const frameMs = rawMs + accumulatedSkip;
    accumulatedSkip = 0;
    last = now;

    const dt = clock.advance(frameMs / 1000);

    // Measure WORK, not the interval. The loop paces to 60fps, so the interval
    // is ~16.7ms on any device with headroom and reveals nothing about cost.
    const workStart = performance.now();
    try {
      onFrame(dt, clock.time, frameMs);
    } catch (err) {
      // One throwing frame must not kill the loop and leave a child on a
      // frozen screen. Log and keep going.
      console.error('[arcade] frame threw', err);
    }
    quality?.sample(performance.now() - workStart);
  }

  return {
    start() {
      if (running) return;
      running = true;
      last = 0;
      accumulatedSkip = 0;
      renderer.setAnimationLoop(frame);
    },

    stop() {
      running = false;
      renderer.setAnimationLoop(null);
    },

    /** Pause without tearing down — used when the app is backgrounded. */
    pause() {
      running = false;
    },

    resume() {
      if (running) return;
      running = true;
      last = 0; // discard the gap; clock.advance would clamp it anyway
      accumulatedSkip = 0;
      renderer.setAnimationLoop(frame);
    },

    get running() {
      return running;
    },
  };
}

export { TARGET_FPS, MIN_FRAME_MS };
