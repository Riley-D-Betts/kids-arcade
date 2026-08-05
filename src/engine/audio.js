// Synthesised audio. There are no sound files in this project.
//
// The hard part is not synthesis, it is iOS. Two failures shape this file:
//
// 1. An AudioContext starts suspended and can only be resumed inside a real
//    user gesture. Miss that and the arcade is silent from launch.
//
// 2. Far worse: after enough interruptions — screen lock, Siri, a call on a
//    paired iPhone, AirPods connecting and changing the hardware sample rate —
//    WebKit will report `state === 'running'` while the graph produces no
//    audio at all. `resume()` resolves, everything looks healthy, and nothing
//    comes out. Every reward in this product is a sound, so a silent arcade is
//    a broken arcade, and the failure is completely invisible on a Windows dev
//    machine. The only reliable detection is to check that `currentTime`
//    actually advances, and the only reliable fix is to throw the context away
//    and build a new one.

import { RECIPES } from './sfx.js';

// How long a one-shot may wait before we consider the context wedged.
const LIVENESS_CHECK_MS = 260;
// Don't re-check more often than this; each check costs a timer.
const LIVENESS_INTERVAL_MS = 4000;
// Two identical sounds inside this window collapse into one. Prevents the
// comb-filtered mush of ten simultaneous identical pops without ever ignoring
// the child's actual input — the visual response still fires every time.
const RETRIGGER_GUARD_MS = 25;
// Hard ceiling on simultaneous voices. Beyond this the oldest is stolen.
const MAX_VOICES = 24;

export function createAudio({ muted = false } = {}) {
  let ctx = null;
  let master = null;
  let compressor = null;
  let noiseBuffer = null;

  let unlocked = false;
  let isMuted = muted;
  let voices = 0;
  let rebuilds = 0;

  const lastPlayed = new Map(); // recipe name -> timestamp
  const activeLoops = new Map(); // handle id -> { nodes, tag }
  let nextLoopId = 1;

  let suspendedDeliberately = false;
  let lastLivenessCheck = 0;
  let lastCurrentTime = -1;

  function buildGraph() {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;

    ctx = new AudioCtor({ latencyHint: 'interactive' });

    // Compressor before the master gain. This is the anti-mush mechanism: a
    // child mashing the screen produces many overlapping voices, and without
    // it the sum clips into a harsh buzz on the iPad's small speakers.
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 24;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.14;

    master = ctx.createGain();
    master.gain.value = isMuted ? 0 : 0.9;

    compressor.connect(master);
    master.connect(ctx.destination);

    // One second of white noise, reused by every noise voice. Generating it
    // per sound would allocate a megabyte a second during a firework.
    const rate = ctx.sampleRate;
    noiseBuffer = ctx.createBuffer(1, rate, rate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    return true;
  }

  async function teardownGraph() {
    for (const [, loop] of activeLoops) stopLoopNodes(loop);
    activeLoops.clear();
    voices = 0;
    try {
      await ctx?.close();
    } catch {
      /* already closed */
    }
    ctx = null;
    master = null;
    compressor = null;
    noiseBuffer = null;
  }

  function stopLoopNodes(loop) {
    for (const node of loop.nodes) {
      try {
        node.stop?.();
        node.disconnect();
      } catch {
        /* already stopped */
      }
    }
  }

  /**
   * Rebuild from scratch. The only reliable recovery from a context that
   * claims to be running while producing silence.
   */
  async function rebuild() {
    rebuilds++;
    console.warn(`[arcade] audio context wedged; rebuilding (#${rebuilds})`);
    await teardownGraph();
    if (!buildGraph()) return;
    try {
      await ctx.resume();
    } catch {
      /* will retry on the next gesture */
    }
    lastCurrentTime = -1;
  }

  /**
   * Called on every user gesture. Cheap when everything is healthy.
   *
   * Bound to pointerdown rather than a one-time listener because on iOS the
   * context can be suspended again at any point by the system, and the next
   * touch is the only guaranteed opportunity to bring it back.
   */
  function unlock() {
    if (!ctx && !buildGraph()) return;
    unlocked = true;
    // A touch is the child asking for sound back.
    suspendedDeliberately = false;

    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }

    const now = Date.now();
    if (now - lastLivenessCheck < LIVENESS_INTERVAL_MS) return;
    lastLivenessCheck = now;

    const before = ctx.currentTime;
    setTimeout(() => {
      if (!ctx) return;
      // A context we suspended on purpose, or one belonging to a backgrounded
      // app, is not wedged — it is doing exactly what we asked. Rebuilding it
      // here would resurrect audio while the iPad is locked and would fight
      // every backgrounding for the rest of the session.
      if (suspendedDeliberately || document.visibilityState === 'hidden') return;

      const advanced = ctx.currentTime > before;
      // 'interrupted' is a non-standard WebKit state and does not appear in
      // the spec's enum, so compare positively against 'running'.
      const healthy = ctx.state === 'running' && advanced;
      if (!healthy) rebuild();
      lastCurrentTime = ctx.currentTime;
    }, LIVENESS_CHECK_MS);
  }

  /** Realise one plan voice onto the graph. */
  function renderVoice(voice, when) {
    const start = when + (voice.delay ?? 0);
    const gain = ctx.createGain();

    let source;
    if (voice.kind === 'noise') {
      source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
    } else {
      source = ctx.createOscillator();
      source.type = voice.wave ?? 'sine';
      source.frequency.setValueAtTime(voice.freq[0], start);
      if (voice.freq[1] !== voice.freq[0]) {
        // Exponential ramps cannot cross or reach zero.
        source.frequency.exponentialRampToValueAtTime(
          Math.max(voice.freq[1], 1),
          start + voice.attack + voice.decay,
        );
      }
    }

    let node = source;
    if (voice.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = voice.filter.type;
      filter.Q.value = voice.filter.q ?? 1;
      filter.frequency.setValueAtTime(voice.filter.freq[0], start);
      if (voice.filter.freq[1] !== voice.filter.freq[0]) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(voice.filter.freq[1], 1),
          start + voice.attack + voice.decay,
        );
      }
      node.connect(filter);
      node = filter;
    }

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(voice.peak, 0.0002), start + voice.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + voice.attack + voice.decay);

    node.connect(gain);
    gain.connect(compressor);

    const stopAt = start + voice.attack + voice.decay + 0.02;
    source.start(start);
    source.stop(stopAt);

    voices++;
    source.onended = () => {
      voices--;
      try {
        gain.disconnect();
      } catch {
        /* already gone */
      }
    };
  }

  const api = {
    get ready() {
      return Boolean(ctx) && unlocked;
    },
    get state() {
      return ctx?.state ?? 'none';
    },
    get voiceCount() {
      return voices;
    },
    get rebuildCount() {
      return rebuilds;
    },
    get muted() {
      return isMuted;
    },

    unlock,

    setMuted(value) {
      isMuted = value;
      if (master) {
        // Ramp rather than jump: a hard gain change clicks audibly.
        master.gain.setTargetAtTime(value ? 0 : 0.9, ctx.currentTime, 0.02);
      }
    },

    /**
     * @param {keyof RECIPES} name
     * @param {object} [params] passed to the recipe
     */
    play(name, params = {}) {
      if (!ctx || ctx.state !== 'running' || isMuted) return false;

      const recipe = RECIPES[name];
      if (!recipe) {
        console.warn(`[arcade] unknown sound "${name}"`);
        return false;
      }

      // Collapse identical retriggers. Note this limits SOUND, never events:
      // the caller's visual response has already happened.
      const now = performance.now();
      const key = name + (params.step ?? '');
      if (now - (lastPlayed.get(key) ?? -Infinity) < RETRIGGER_GUARD_MS) return false;
      lastPlayed.set(key, now);

      const plan = recipe(params);
      // Count the plan's voices, not just "are we already full". A six-voice
      // crackle admitted at 23 active would land at 29 and blow the ceiling
      // the compressor is sized around.
      if (voices + plan.voices.length > MAX_VOICES) return false;

      const when = ctx.currentTime + 0.005;
      for (const voice of plan.voices) renderVoice(voice, when);
      return true;
    },

    /**
     * A continuous tone whose pitch and volume can be steered — an engine
     * drone, a net moving through water.
     */
    loop({ wave = 'sawtooth', freq = 220, gain = 0.1, filterHz = 900, tag = null } = {}) {
      if (!ctx || ctx.state !== 'running') return null;

      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.value = freq;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = filterHz;

      const g = ctx.createGain();
      g.gain.value = 0;

      osc.connect(filter);
      filter.connect(g);
      g.connect(compressor);
      osc.start();
      g.gain.setTargetAtTime(isMuted ? 0 : gain, ctx.currentTime, 0.08);

      const id = nextLoopId++;
      activeLoops.set(id, { nodes: [osc, filter, g], tag });

      return {
        id,
        set(next = {}) {
          if (!ctx) return;
          const t = ctx.currentTime;
          if (next.freq !== undefined) osc.frequency.setTargetAtTime(next.freq, t, 0.04);
          if (next.gain !== undefined) {
            g.gain.setTargetAtTime(isMuted ? 0 : next.gain, t, 0.06);
          }
          if (next.filterHz !== undefined) {
            filter.frequency.setTargetAtTime(next.filterHz, t, 0.06);
          }
        },
        stop() {
          const loop = activeLoops.get(id);
          if (!loop) return;
          activeLoops.delete(id);
          if (ctx) g.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
          setTimeout(() => stopLoopNodes(loop), 220);
        },
      };
    },

    /** Stop everything a given game started. Called during teardown. */
    stopTag(tag) {
      for (const [id, loop] of [...activeLoops]) {
        if (loop.tag !== tag) continue;
        activeLoops.delete(id);
        stopLoopNodes(loop);
      }
    },

    /** Suspend while backgrounded so nothing plays into a locked screen. */
    async suspend() {
      suspendedDeliberately = true;
      try {
        await ctx?.suspend();
      } catch {
        /* not running */
      }
    },

    dispose() {
      return teardownGraph();
    },
  };

  return api;
}

export { RETRIGGER_GUARD_MS, MAX_VOICES, LIVENESS_CHECK_MS };
