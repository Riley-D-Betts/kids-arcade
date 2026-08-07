// The orchestrator. Owns the renderer, the loop and the router; assembles the
// ctx handed to each game; runs the teardown sequence.
//
// Phase 2 scope: ctx carries the pieces that exist today. input, audio,
// particles, cam and diff are added by their own phases (3, 4, 5, 6) — the
// contract in docs is the target shape, and this assembles the part of it that
// is real. Games are not written until phase 7, so nothing depends on the gaps.

import * as THREE from 'three';
import { createRenderer } from './renderer.js';
import { createClock } from './clock.js';
import { createLoop } from './loop.js';
import { createQuality } from './quality.js';
import { createLayout } from './layout.js';
import { createResourcePool } from './resources.js';
import { createTimers } from './timers.js';
import { createTweens } from './tween.js';
import { createRng } from './rng.js';
import { teardownScene } from './teardown.js';
import { createInput } from './input.js';
import { createPicking } from './picking.js';
import { createAudio } from './audio.js';
import { createParticles } from './particles.js';
import { createCameraFx } from './camera-fx.js';
import { difficultyFor, rememberDifficulty } from './difficulty-registry.js';
import { createCamera } from '../art/camera-rig.js';
import { createDevHud } from './dev-hud.js';
import * as shared from './shared.js';
import { PALETTE, TOY } from '../art/palette.js';

export function createApp({ canvas, initialMuted = false }) {
  const quality = createQuality({
    onChange: (tier, reason) => console.info(`[arcade] quality -> ${tier.name} (${reason})`),
  });

  const { renderer, applyTier, stats, resetFrameStats, onContextLost, dispose } = createRenderer({
    canvas,
    quality,
  });

  const clock = createClock();

  // A placeholder camera so layout has something to size before a game mounts.
  // Passed as a getter: games bring their own camera and setCamera() swaps it,
  // so layout must always read the current one.
  let camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  const layout = createLayout(renderer, () => camera);

  const hud = createDevHud({ renderer, quality, clock });
  const input = createInput({ target: canvas, layout });
  const audio = createAudio({ muted: initialMuted });

  // ONE particle pool for the whole page, not one per game. It is the single
  // largest allocation in the app, and rebuilding it on every launch would
  // stutter exactly when a child is most excited. Cleared between games.
  const particles = createParticles({ quality: quality.view() });
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  // Every touch, not a one-time listener. On iOS the context can be suspended
  // again at any point by the system — a lock, Siri, an AirPods connection —
  // and the next touch is the only guaranteed chance to bring it back. unlock()
  // is cheap when everything is already healthy.
  canvas.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

  let launchHandler = null;
  let current = null; // { module, instance, scene, world, res, timers, tweens }
  let overlayRenderPending = null;

  function buildCtx(module) {
    const res = createResourcePool(module.id);
    const timers = createTimers(res);
    const tweens = createTweens(res);

    const scene = new THREE.Scene();
    const diff = difficultyFor(module.id, module.difficulty);
    // Everything a game builds goes in `world`, not `scene`. camera-fx shakes
    // this group rather than the camera, so picking rays stay valid.
    const world = new THREE.Group();
    scene.add(world);
    // The shared pool follows the active scene rather than belonging to one.
    scene.add(particles.group);
    const cam = createCameraFx({ world, reducedMotion });

    // Seeded per mount so a session is reproducible from the log if needed.
    const rng = createRng((Date.now() ^ (clock.frame * 2654435761)) >>> 0);

    const ctx = {
      scene,
      world,
      get camera() {
        return camera;
      },
      layout,
      // Scoped to this game and registered with its pool, so a stale handler
      // can never fire into a torn-down scene.
      input: input.scope(res, module.id),
      // Loops are tagged with the game id so teardown can stop everything this
      // game started, even a drone the game itself forgot to stop.
      audio: {
        play: (name, params) => audio.play(name, params),
        loop: (opts = {}) => audio.loop({ ...opts, tag: module.id }),
        get muted() {
          return audio.muted;
        },
      },
      picking: createPicking({ getCamera: () => camera, layout }),
      particles,
      cam,
      diff,
      quality: quality.view(),
      res,
      timers,
      tween: tweens,
      rng,
      palette: PALETTE,
      toy: TOY,
      shared,
      clock,
      goHome: () => goHome(),
      onLaunch: (id) => launchHandler?.(id),
      log: hud.log,
    };

    return { res, timers, tweens, scene, world, ctx, cam };
  }

  function unmount() {
    if (!current) return;

    // Order matters. The instance's own dispose() runs first so it can cancel
    // things while its objects are still valid; then the pool (which cancels
    // timers, tweens and listeners); then the scene-graph sweep as a backstop
    // for anything the game forgot to register.
    try {
      current.instance?.dispose?.();
    } catch (err) {
      console.error('[arcade] game dispose threw', err);
    }

    // Before the pool: a loop node holding a reference to a disposed graph is
    // the one thing that keeps making noise after a game is gone.
    audio.stopTag(current.module.id);
    rememberDifficulty(current.module.id);
    // Detach BEFORE the scene sweep, or teardownScene would dispose the
    // shared pool's geometry and every later game would render nothing.
    particles.clear();
    current.scene.remove(particles.group);

    current.res.disposeAll();
    teardownScene(current.scene);

    current = null;
    overlayRenderPending = null;
  }

  /**
   * @param {object} module a game module (see docs/contract.md)
   */
  function mount(module) {
    unmount();

    const { res, timers, tweens, scene, world, ctx, cam } = buildCtx(module);
    // The camera comes from the module's named preset, so scale is consistent
    // across the arcade. A game may still return its own to override.
    camera = createCamera(module.camera ?? 'table', layout.state);

    let instance;
    try {
      instance = module.create(ctx);
    } catch (err) {
      console.error(`[arcade] ${module.id} failed to create`, err);
      res.disposeAll();
      teardownScene(scene);
      return null;
    }

    if (instance.camera) camera = instance.camera;
    current = { module, instance, scene, world, res, timers, tweens, cam };

    // Force a layout pass so the game gets a resize() with real numbers before
    // its first frame.
    layout.sync(quality.tier.dprCap);
    instance.resize?.(layout.state);

    return instance;
  }

  function goHome() {
    unmount();
  }

  function frame(dt, time, frameMs) {
    if (layout.sync(quality.tier.dprCap)) {
      current?.instance?.resize?.(layout.state);
    }

    // Wall clock, not game time: resting detection and the parent gate are
    // about how long a real hand has been on real glass, and they must keep
    // working on the home screen where no game is running.
    input.tick(performance.now());

    if (current) {
      current.timers.tick(dt);
      current.tweens.tick(dt);
      try {
        current.instance.update?.(dt, time);
      } catch (err) {
        console.error(`[arcade] ${current.module.id} update threw`, err);
      }
      // The app owns the shared particle pool and the shake, so the app drives
      // them; games only emit and request. Without this the emissions land in
      // a system that never simulates them — every call succeeds, the
      // particles are stored, and absolutely nothing appears on screen.
      current.cam.update(dt);
      particles.update(dt);
    }

    resetFrameStats();
    if (current) {
      renderer.render(current.scene, camera);

      // A game may supply a second pass for HUD-ish content (a steering wheel,
      // a progress row) that must not be affected by camera shake.
      const overlay = current.instance.overlay;
      if (overlay?.scene && overlay?.camera) {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(overlay.scene, overlay.camera);
        renderer.autoClear = true;
      }
    }

    hud.frame(frameMs);
  }

  const loop = createLoop({ renderer, clock, quality, onFrame: frame });

  // Pause when backgrounded. Without this the loop keeps integrating while the
  // iPad is locked, and audio nodes keep running against a suspended context.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      loop.pause();
      current?.instance?.pause?.();
      // Nothing should play into a locked screen or over another app.
      audio.suspend();
    } else {
      current?.instance?.resume?.();
      loop.resume();
      // Do NOT resume audio here — iOS only reliably resumes inside a user
      // gesture, and calling it outside one can leave the context in the
      // running-but-silent state this engine exists to detect. The next touch
      // brings it back.
    }
  });

  onContextLost(() => {
    loop.pause();
  });

  return {
    renderer,
    quality,
    layout,
    clock,
    hud,
    input,
    audio,
    particles,
    mount,
    unmount,
    goHome,
    start: () => loop.start(),
    stop: () => loop.stop(),
    stats,

    /** Swap the active camera. Called by the camera rig in phase 5. */
    setCamera(next) {
      camera = next;
      layout.sync(quality.tier.dprCap);
    },

    applyTier,

    /** The shell registers here; the home screen calls it through ctx. */
    onLaunch(fn) {
      launchHandler = fn;
    },

    destroy() {
      loop.stop();
      unmount();
      dispose();
    },

    get current() {
      return current?.module?.id ?? null;
    },

    /** The live scene graph. For tests and on-device debugging only. */
    debugScene() {
      return current?.scene ?? null;
    },

    /** The live camera. Lets a test project a world object to screen space. */
    debugCamera() {
      return camera;
    },
  };
}
