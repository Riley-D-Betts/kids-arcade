# Arcade — Implementation Blueprint

Self-hosted procedural Three.js arcade for ages 2–5. iPad landscape PWA, offline, zero external assets, zero runtime network.

This document supersedes the three source designs. Where they conflicted, one option is chosen and the other is deleted. Build from this.

---

## 0. Frozen global decisions

| Decision | Committed value |
|---|---|
| Dependencies | prod: `three` (pinned exact `0.180.0`). dev: `vite`, `vitest`, `@playwright/test`. Nothing else, ever. |
| Module strategy | Lazy `import()` per game; metadata + tile icons stay in the entry chunk. |
| Game contract | Metadata object + `create(ctx)` factory returning a closure instance. No module-level mutable state in `src/games/`. |
| Difficulty | Integer rungs, fast up, faster down, hard rescue to floor, committed at round boundaries, driven by accumulated `dt` (never `setTimeout`). |
| Directory naming | `src/engine/`, `src/art/`, `src/shell/`, `src/games/`, `tools/`. All filenames and game ids lowercase-kebab. |
| Palette | One file, `src/art/palette.js`. `tools/brand.mjs` imports it. No colour literal exists anywhere else. |
| Brand background | Sky blue `#8FD8FF` — manifest `background_color`/`theme_color`, meta `theme-color`, inline boot CSS, splash PNGs, icon backdrop, renderer clear colour. No dark launch. |
| Status bar | `black-translucent` + a CSS top scrim inside `#ui` (28pt, `rgba(0,0,0,.30)` → transparent). Full-bleed canvas; white system glyphs stay legible. |
| Materials | `MeshLambertMaterial` default, `MeshPhongMaterial` for shiny. `MeshStandardMaterial`, `MeshPhysicalMaterial`, `MeshToonMaterial` are banned (CI-enforced). |
| Particles | One app-owned pooled system, two `InstancedMesh` pools: `flake` (opaque Lambert box, cap 400) and `spark` (additive `MeshBasicMaterial` sphere, cap 1200). `THREE.Points` is banned in games (CI-enforced). |
| Numerals | Stroke-skeleton → `CatmullRomCurve3` → `TubeGeometry` with sphere joint caps. No Bézier outlines, no `TextGeometry`, no `fillText`. |
| Tone mapping | `NoToneMapping`. Lighting budgeted to peak irradiance ≈ 1.05 so saturated colours never clip. |
| Container | `nginxinc/nginx-unprivileged:1.27-alpine`, plain HTTP on **8080**. That number appears in exactly one place per artifact and is quoted everywhere else. |
| Hosting | Root of its own hostname (`arcade.example.com`). Subpaths are not supported. |
| Build target | `safari15.4`. |

---

## 1. File tree

```
C:\Code\Arcade\
├─ package.json                         scripts + pinned deps; PowerShell-safe (no POSIX syntax)
├─ package-lock.json                    committed; Dockerfile depends on it
├─ vite.config.js                       build config + plugin chain + vitest `test` block
├─ playwright.config.js                 WebKit-only, runs against the Docker container on :8080
├─ index.html                           shell markup, meta tags, inline boot screen CSS
├─ .gitattributes                       `* text=auto eol=lf` — CRLF must never reach the Linux build
├─ .gitignore                           node_modules, dist, playwright-report, test-results
├─ .dockerignore                        keeps the Windows build context small
├─ Dockerfile                           node:24-alpine build stage → unprivileged nginx runtime
├─ docker-compose.yml                   service on the external `proxy` network, hardened
├─ docker/
│  └─ nginx.conf                        MIME, per-location Cache-Control, CSP, /healthz
├─ docs/
│  ├─ contract.md                       the game/ctx/difficulty contract; every game file's header links here
│  ├─ proxy.md                          Traefik / Caddy / nginx-proxy-manager snippets
│  ├─ ipad-setup.md                     Add to Home Screen, Rotation Lock, Guided Access, Auto-Lock
│  └─ three-upgrade.md                  checklist of version-sensitive behaviours to re-verify
├─ tools/
│  ├─ png.mjs                           zero-dep PNG encoder + header parser (node:zlib)
│  ├─ brand.mjs                         software rasteriser + drawLogo(); imports src/art/palette.js
│  ├─ vite-plugin-icons.mjs             emits icon/splash PNGs, injects <link> tags via transformIndexHtml
│  ├─ vite-plugin-manifest.mjs          emits dist/app.webmanifest from brand.mjs
│  ├─ vite-plugin-sw.mjs                emits dist/sw.js with the real precache list + content BUILD_ID
│  ├─ vite-plugin-gzip.mjs              writes .gz siblings so nginx `gzip_static` is not dead config
│  ├─ verify-dist.mjs                   artifact assertions; runs in CI and inside `docker build`
│  ├─ clean.mjs                         cross-platform rmdir for dist/
│  ├─ png.test.js                       PNG round-trip, dimensions, full opacity
│  └─ precache.test.js                  precache list completeness, POSIX-path regex, BUILD_ID stability
├─ tests/
│  └─ e2e/boot.spec.js                  boot, zero external requests, game mount, offline reload
└─ src/
   ├─ main.js                           entry: suppressors, boot removal, install guide, createApp()
   ├─ styles.css                        the non-negotiable iOS CSS (fixed body, touch-action, safe area, scrim)
   ├─ sw.js                             service worker template (__PRECACHE__ / __BUILD_ID__ substituted)
   ├─ pwa/
   │  ├─ register.js                    SW registration, update policy, controllerchange guard
   │  ├─ install-guide.js               browser-mode-only Add-to-Home-Screen guide (never seen by the child)
   │  └─ nuke.js                        unregister all SWs + delete all caches + reload (parent panel + ?sw=off)
   ├─ engine/
   │  ├─ app.js                         orchestrator: owns renderer/loop/router, assembles ctx, teardown sequence
   │  ├─ renderer.js                    the single WebGLRenderer, context-loss watchdog, one-shot AA downgrade
   │  ├─ layout.js                      per-frame size/DPR/safe-inset sync, chromeRect, world-space rect helpers
   │  ├─ loop.js                        setAnimationLoop wrapper, dt clamp, 60fps cap, pause/resume
   │  ├─ clock.js                       game-time accumulator (pauses with the loop) — the only time source games see
   │  ├─ timers.js                      dt-driven timeouts/intervals registered through ResourcePool
   │  ├─ input.js                       pointer router, scopes, press/tap/drag, drag lock, parent gesture
   │  ├─ picking.js                     raycast helpers, hit proxies, screen-space nearest fallback, plane picks
   │  ├─ audio.js                       AudioContext lifecycle + liveness watchdog, master chain, voices, loops
   │  ├─ sfx.js                         one-shot synthesis recipes
   │  ├─ loops.js                       continuous synthesis recipes (engine drone, net swish)
   │  ├─ quality.js                     refresh-relative frame sampling, tier definitions, deferred application
   │  ├─ difficulty.js                  the adaptive ramp (rungs, rescue, stall, pending/commit)
   │  ├─ difficulty-registry.js         in-memory Map<gameId, Difficulty>; page load == session
   │  ├─ resources.js                   ResourcePool — the disposal/subscription ledger
   │  ├─ teardown.js                    manual scene-graph disposal sweep honouring userData.shared
   │  ├─ particles.js                   pooled flake + spark InstancedMesh system
   │  ├─ particle-presets.js            named burst configurations
   │  ├─ camera-fx.js                   clamped world-group shake; no FOV punch; honours reduced-motion
   │  ├─ shared.js                      app-lifetime caches: materials, digits, noise buffer, blob-shadow texture
   │  ├─ tween.js                       ~60-line tween + easing table
   │  ├─ rng.js                         mulberry32 + range/int/pick/shuffle
   │  └─ dev-hud.js                     DEV/?debug=1 overlay: fps, tier, renderer.info, leak delta, live pointers
   ├─ art/
   │  ├─ palette.js                     THE colour source of truth (incl. ink, lime, magenta)
   │  ├─ lighting.js                    applyStandardRig(scene, quality); applyNightRig(scene) for fireworks
   │  ├─ camera-rig.js                  named presets: table, tank, sky, road, ortho
   │  ├─ materials.js                   toyMat(hex, {shiny}) — cached, shared, immutable
   │  ├─ shapes.js                      roundedBox, capsule, hitSphere, ring, plate
   │  ├─ outline.js                     outline(kind, size) → Vector2[] for star/heart/cross/hex/tri/roundRect
   │  ├─ ground.js                      makeGround(hex, radius)
   │  ├─ sky.js                         vertex-coloured gradient dome + cloud clusters, no textures
   │  ├─ blob-shadow.js                 LOW-tier fake shadow (shared 128px CanvasTexture)
   │  ├─ digits.js                      DIGIT_STROKES table + makeDigitGeometry(n), cached
   │  └─ animals.js                     makeAnimal(species) → Group with .idle(t)/.react()/.voice
   ├─ shell/
   │  ├─ home.js                        home screen; implements the game contract; attract loop
   │  ├─ home-tiles.js                  4×2 grid layout + accent plates
   │  ├─ icons/                         eight tiny icon builders, always in the entry chunk
   │  │  ├─ balloon-pop.js  fireworks.js  shape-sorter.js  color-mixer.js
   │  │  └─ silly-drive.js  fish-catch.js  memory-match.js  counting-zoo.js
   │  ├─ transition.js                  DOM curtain wipe + the switch state machine (awaits load())
   │  ├─ chrome.js                      DOM UI mounting; the home button
   │  ├─ svg-icons.js                   inline SVG path strings (house, speaker, gauge, broom, x, rotate)
   │  ├─ parent-menu.js                 three-finger gate target: mute, quality, reset, apply-update, nuke, build id
   │  └─ rotate-hint.js                 soft translucent landscape hint; never pauses, never mutes
   └─ games/
      ├─ registry.js                    [{ id, accent, camera, difficulty, icon, load }] — the only game index
      ├─ balloon-pop/    index.js  art.js  logic.js  logic.test.js
      ├─ fireworks/      index.js  art.js  logic.js  logic.test.js
      ├─ shape-sorter/   index.js  art.js  logic.js  logic.test.js
      ├─ color-mixer/    index.js  art.js  logic.js  logic.test.js
      ├─ silly-drive/    index.js  art.js  logic.js  logic.test.js
      ├─ fish-catch/     index.js  art.js  logic.js  logic.test.js
      ├─ memory-match/   index.js  art.js  logic.js  logic.test.js
      └─ counting-zoo/   index.js  art.js  logic.js  logic.test.js
```

Plus engine unit tests co-located: `src/engine/{difficulty,rng,resources,particles,input,audio,layout}.test.js`.

**Structural rules, CI-enforced by `tools/verify-dist.mjs` + a lint script:**
- `src/games/*/logic.js` may import only `three`'s `Vector2`/`Vector3`/`MathUtils` — nothing else from `three`, no DOM.
- No file under `src/games/` may contain `MeshStandardMaterial`, `MeshPhysicalMaterial`, `MeshToonMaterial`, `THREE.Points`, `renderer.render`, `setPixelRatio`, or `shadowMap`.
- Every game directory is reachable only through `registry.js`'s `load()`.

---

## 2. Interface contracts

### 2.1 Game module

```js
// src/games/balloon-pop/index.js
export default {
  id: 'balloon-pop',
  camera: 'sky',                    // key into art/camera-rig.js PRESETS
  night: false,                     // true → applyNightRig instead of applyStandardRig
  difficulty: {                     // or null to opt out entirely (fireworks)
    levels: 5, window: 5, up: 0.80, down: 0.45, minSamples: 3,
    fastUpBoost: 2, rescueStreak: 3, stallMs: 12000,
  },
  create(ctx) {
    // build everything here; instantiate every material you will ever use
    return {
      update(dt, t) {},             // dt is clamped game time; t is accumulated game time
      resize(layout) {},            // optional; also called once after create
      pause() {}, resume() {},      // optional
      overlay: null,                // optional { scene, camera } rendered after the main pass
      dispose() {},                 // optional, idempotent, must not throw
    };
  },
};
```

### 2.2 Registry entry

Metadata and the tile icon live in the entry chunk; the implementation is lazy. This is what makes chunking real instead of nominal.

```js
// src/games/registry.js
import balloonPopIcon from '../shell/icons/balloon-pop.js';
export const GAMES = [
  { id: 'balloon-pop', accent: PALETTE.pink, icon: balloonPopIcon,
    load: () => import('./balloon-pop/index.js') },
  // ...seven more
];
```

`verify-dist.mjs` asserts eight distinct game chunks exist and that no per-game marker string appears in the entry chunk.

### 2.3 `ctx`

| Field | Type | Notes |
|---|---|---|
| `ctx.scene` | `THREE.Scene` | Fresh per launch. Light rig applied. `particles.group` attached. |
| `ctx.world` | `THREE.Group` | **Put everything here.** `camera-fx` shakes this group, not the camera, so picking rays are unaffected. |
| `ctx.camera` | `PerspectiveCamera` \| `OrthographicCamera` | From the `camera` preset. Aspect maintained by the shell. |
| `ctx.layout` | Layout | `w,h,dpr,aspect,safe{t,r,b,l},chromeRect,worldRectAt(cam,d),worldSafeRectAt(cam,d)` |
| `ctx.input` | InputScope | Per-game, auto-disposed. §4. |
| `ctx.audio` | AudioFacade | `play(name,opts)`, `loop(name,params) → handle`. Tags every voice with the game id. |
| `ctx.particles` | Particles | `burst(preset\|opts)`, `trail(opts)`, `setCapacityHint(n)`. §6. |
| `ctx.cam` | CameraFx | `shake(amp, ms)` only. Clamped, summed, 250 ms refractory. |
| `ctx.diff` | Difficulty | Session instance, or a no-op null object when `difficulty: null`. §3. |
| `ctx.quality` | QualityView | `{ tier, shadows, decor, particleBudget, seg(n) }` — frozen for this game's lifetime. |
| `ctx.res` | ResourcePool | The disposal ledger. Everything disposable goes through it. |
| `ctx.timers` | Timers | `after(ms,fn)`, `every(ms,fn)` — **game-time**, pause-aware, res-registered. |
| `ctx.tween` | `(opts) => Handle` | res-registered, cancelled at teardown. |
| `ctx.rng` | fn | `rng()`, `rng.range(a,b)`, `rng.int(n)`, `rng.pick(arr)`, `rng.shuffle(arr)`. |
| `ctx.palette` | object | `src/art/palette.js`. |
| `ctx.art` | object | `{ toyMat, makeGround, makeSkyDome, makeBlobShadow, roundedBox, hitSphere, outline, makeDigit, makeAnimal }` |
| `ctx.goHome` | fn | Also wired to the home button. |

Games **may not** call `renderer.render`, `setPixelRatio`, `setRenderTarget`, or mutate `shadowMap`/global renderer state. `ctx.renderer` is not exposed. A second pass is available only via the returned `overlay`.

### 2.4 ResourcePool

```js
createResourcePool(tag) => {
  geo(g) → g, mat(m) → m, tex(t) → t, own(disposable) → disposable,
  listener(target, type, fn, opts) → off,
  onDispose(fn),
  disposeAll(),   // idempotent; a throwing callback never aborts the rest
}
```

### 2.5 Difficulty

```js
createDifficulty({
  levels = 5,
  window = 5,          // rolling outcome buffer
  up = 0.80,           // promote at >= 80% over the window
  down = 0.45,         // demote at <= 45% (asymmetric: down is easier to trigger than up)
  minSamples = 3,
  fastUpBoost = 2,     // first two promotions of a session jump 2 rungs
  rescueStreak = 3,    // N consecutive struggles with no success → snap to level 0
  stallMs = 12000,     // game-time with no success → auto-struggle, repeating
}) => Difficulty
```

```js
diff.success({ fast = true } = {})  // the child did the thing. Slowness NEVER produces a struggle.
diff.struggle()                     // an explicit failure event (balloon escaped, wrong hole)
diff.tick(dt)                       // called by the loop; drives the stall rule
diff.commit()                       // applies any pending level change. GAMES CALL THIS AT ROUND BOUNDARIES.
diff.level                          // integer 0..levels-1, changes ONLY inside commit()
diff.t                              // level / (levels-1)
diff.lerp(a, b)                     // a + (b - a) * t
diff.pick(array)                    // array indexed by level, clamped
diff.trial(ms, onTimeout)           // game-time trial; timeout records struggle and offers help
diff.on('change', ({ level, dir }) => {})   // DEV overlay only; never surfaced to the child
```

**Algorithm.** Outcomes push into a ring of length `window`. Pending change is computed after each outcome and applied only by `commit()`:
- **Promote +1** when the last 3 outcomes are all `success` and at least 2 were `fast`. The first two promotions of a session promote by `fastUpBoost` rungs instead. No cooldown.
- **Demote −1** when `buffer.length >= minSamples` and `rate <= down`.
- **Rescue → 0** immediately on `rescueStreak` consecutive struggles with no intervening success. Overrides everything.
- **Stall** — every `stallMs` of game time without a `success()`, record one `struggle()`.
- Clamped `[0, levels-1]`. Never announced: no sound, no visual, no "level up".

**Registry** (`difficulty-registry.js`) holds `Map<gameId, {diff, lastLevel, lastOutcomes}>` in module scope — a page load *is* a session, nothing is persisted anywhere. Re-entering a game resumes at `max(0, lastLevel - 1)`, or `0` if the last three outcomes were struggles.

**Why `commit()` matters:** a level change must never resize a balloon under a finger or reshuffle a board mid-flip. In DEV, `app.js` warns if a game accumulates more than 8 uncommitted outcomes.

---

## 3. Bootstrap, renderer, layout

### `index.html` head

```html
<meta charset="utf-8">
<title>Arcade</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Arcade">
<meta name="theme-color" content="#8FD8FF">
<meta name="format-detection" content="telephone=no">
<link rel="manifest" href="/app.webmanifest">
<!-- apple-touch-icon / icon / apple-touch-startup-image links injected by vite-plugin-icons -->
<style>/* inline boot screen: #8FD8FF background + CSS-only bouncing plate */</style>
```

Body:

```html
<canvas id="gl"></canvas>
<div id="ui">              <!-- pointer-events:none, safe-area padded -->
  <div id="scrim"></div>   <!-- 28pt top gradient so the status bar stays legible -->
  <button id="home" aria-label="home"></button>
  <div id="parentRing" hidden></div>
  <div id="parentMenu" hidden></div>
</div>
<div id="wipe"></div>
<div id="rotate" hidden></div>
<div id="boot"></div>
<script type="module" src="/src/main.js"></script>
```

### `styles.css` — the load-bearing rules

```css
html, body { margin:0; padding:0; position:fixed; inset:0; overflow:hidden;
             overscroll-behavior:none; background:#8FD8FF; touch-action:none;
             -webkit-user-select:none; user-select:none;
             -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent; }
#gl  { display:block; position:fixed; inset:0; width:100%; height:100%; touch-action:none; }
#ui  { position:fixed; inset:0; pointer-events:none;
       padding: env(safe-area-inset-top) env(safe-area-inset-right)
                env(safe-area-inset-bottom) env(safe-area-inset-left); }
#ui button { pointer-events:auto; }
#scrim { position:absolute; top:0; left:0; right:0; height:28px;
         background:linear-gradient(rgba(0,0,0,.30), rgba(0,0,0,0)); }
#home { position:absolute; width:88px; height:88px; border:0; background:none;
        top: 28px; right: 16px; }        /* inside #ui, so already safe-area padded */
@media (prefers-reduced-motion: reduce) { /* boot animation off; engine disables shake */ }
```

**Home button is top-right**, not bottom-left. Bottom-left is the palm rest and Silly Drive's steering surface; the bottom edge is the home-indicator swipe; top-left is the status-bar clock and iPadOS window controls. It commits on `pointerdown` *and* `pointerup` on the button (a brushing palm cannot fire it), single tap, no confirmation.

### Global input suppression (`main.js`, installed once)

```js
['gesturestart','gesturechange','gestureend']
  .forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive:false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive:false });
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('selectstart', e => e.preventDefault());
```

No `touchend` double-tap suppressor — `touch-action:none` already handles double-tap zoom, and a global timestamp-based suppressor breaks multi-finger play, which is the arcade's defining interaction.

### `renderer.js`

```js
new THREE.WebGLRenderer({ canvas, antialias:true, alpha:false, depth:true, stencil:false,
  premultipliedAlpha:true, preserveDrawingBuffer:false, powerPreference:'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;   // set once at boot, never changed
renderer.setClearColor(PALETTE.sky, 1);
```

**AA downgrade (one shot, boot only).** After the home screen's first 60 frames, if the median frame interval exceeds `1.6 × refreshMs`, rebuild the context *properly*: `forceContextLoss()`, `dispose()`, remove the `<canvas>`, insert a fresh one with the same id, construct a new renderer with `antialias:false`. `getContext()` cannot change creation attributes — the canvas element must be replaced. Never mid-session.

**Context-loss recovery — reload is the guarantee, restore is the fast path.**

```js
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  loop.stop(); audio.suspend(); showBoot();
  lostTimer = setTimeout(() => {
    if (document.visibilityState === 'visible') location.reload();
  }, 3000);
}, false);
canvas.addEventListener('webglcontextrestored', () => {
  clearTimeout(lostTimer); shared.rebuild(); app.relaunchCurrent(); loop.start(); hideBoot();
});
```
Plus: on the first frame after `visibilitychange → visible`, if `renderer.getContext().isContextLost()`, reload immediately. Everything is precached so reload is sub-second, and landing on the home screen with a fresh session is exactly the required difficulty behaviour. Without this, iPadOS leaves the child on a frozen screen they cannot escape under Guided Access.

### `layout.js`

```js
createLayout(canvas, uiEl, renderer, quality) => {
  w, h, dpr, aspect, safe:{t,r,b,l}, chromeRect,
  sync(),                              // every frame
  onChange(fn) → off,
  worldRectAt(camera, dist)     → { w, h },
  worldSafeRectAt(camera, dist) → { x, y, w, h },
}
```

`sync()` is the entire resize strategy — no `resize`/`orientationchange` listeners. Every frame it reads `canvas.clientWidth/Height`, `devicePixelRatio`, **and** the four computed paddings of `#ui`, and emits `change` if any of the six values moved. Reading insets every frame (one `getComputedStyle` on a five-node DOM) is required: iPadOS changes `env(safe-area-inset-*)` without any canvas resize when entering standalone, when the home indicator appears, and when Guided Access starts.

`worldRectAt` branches on `camera.isOrthographicCamera` and returns `(right-left)/zoom, (top-bottom)/zoom` — the perspective `tan(fov/2)` path yields `NaN` for the home screen's ortho camera.

`chromeRect` is the CSS-px rect the shell has reserved (the home button). `input.js` never delivers a `press` or `dragstart` that begins inside it.

### Frame loop (`app.js`)

```js
loop.start((rawDt, wallT) => {
  const dt = Math.min(rawDt, 1 / 20);
  if (quality.refreshMs < 12 && (frame++ & 1)) return;   // cap ProMotion at 60 fps
  layout.sync();
  quality.sample(rawDt);
  clock.advance(dt);                 // game time — pauses with the loop
  timers.update(dt);
  diff?.tick(dt);
  tweens.update(dt);
  cameraFx.update(dt);
  particles.update(dt);
  instance?.update(dt, clock.t);
  renderer.render(scene, camera);
  if (instance?.overlay) {
    renderer.autoClear = false; renderer.clearDepth();
    renderer.render(instance.overlay.scene, instance.overlay.camera);
    renderer.autoClear = true;
  }
});
```

`visibilitychange → hidden`: `loop.stop()`, `audio.suspend()`, `input.releaseAll()`, `instance.pause?.()`. `visible`: check context loss, clear the quality ring buffer, `loop.start()`, `instance.resume?.()`; audio resumes on the next pointer.

**Wake lock.** `navigator.wakeLock.request('screen')` on the first pointerdown (try/catch), re-requested on `visibilitychange → visible`. Fireworks' idle show, Memory's peek and Silly Drive's zero-input mode are all watch-only and would otherwise trip Auto-Lock, which then triggers both context loss and audio interruption at once. iPadOS 15 has no API — `docs/ipad-setup.md` covers Auto-Lock → Never.

---

## 4. Input

```js
createInput({ canvas, layout }) → Input
Input.setCamera(camera); Input.enabled = bool; Input.releaseAll();
Input.scope(policy) → InputScope
Input.onParentGesture(fn)
```

```js
scope.on('press'|'tap'|'commit'|'dragstart'|'drag'|'dragend', handler)
scope.pick(list, recursive = false) → hit | null
scope.pickNearest(list, maxPx)      → { object, distancePx } | null   // no default — caller passes it
scope.pickPlane(plane, out)         → Vector3 | null
scope.dispose()
```

Handler payload: `{ id, x, y, nx, ny, dx, dy, totalDx, totalDy, ray, world, throttled }`.

### Thresholds (one constants file, tuned on-device with a real child)

| Constant | Value | Rationale |
|---|---|---|
| tap max duration | 800 ms | toddlers press and hold |
| tap max travel | 28 CSS px | a 20–25 mm contact patch's centroid wanders 15–30 px |
| drag claim threshold | 22 CSS px | must exceed tap travel so a press never becomes a drag |
| drag offset | 1.2× object radius **above** the touch | the finger must never occlude what it is moving — engine-level convention, not per-game |
| resting-pointer flag | held > 1.5 s with < 8 px total travel | palm / forearm |

### Three event tiers

- **`press`** — fires on `pointerdown`, zero latency, commits immediately. Balloon Pop, Fireworks, Fish Catch's tap-lunge, Color Mixer's pots.
- **`commit`** — presses in, lights up and ticks on `pointerdown`; **commits on `pointerup` over the same target**; sliding off cancels silently with no struggle signal. Counting Zoo plaques, Memory Match cards, Shape Sorter's two-tap placement, home tiles. Responsiveness without irrevocability — a hesitating 4-year-old can change their mind.
- **`tap`/drag** — for the drag games.

### Multi-touch policy

- Every pointer produces independent `press`/`commit`. Four fingers pop four balloons.
- **One drag at a time, stealable by intent.** The newest `pointerdown` claims the drag; the previous holder is released with a synthetic `dragend`. A pointer flagged *resting* loses the lock, cannot reclaim it, and stops emitting press/tap. A pointer with no event for 1.5 s is released. This is what prevents "a forearm on the glass kills the game", which arrival-order locking guarantees.
- **Release everything** on `pointercancel`, `visibilitychange → hidden`, `pagehide`, `blur`, and when the parent menu opens: synthesize `dragend`, `releasePointerCapture` for every id, clear the pointer map and the lock.
- **Rate limiting applies to audio and heavy particle bursts only, never to events.** The game always receives the event and always shows something; when the audio bucket is empty the payload carries `throttled: true` so the game can skip a burst but still pop the balloon. Input bucket is 30/s purely as a runaway guard.
- No palm rejection by pointer size — `PointerEvent.width/height` are unreliable on iOS. The resting-pointer heuristic covers it.

### Picking assists

1. **Hit proxies** — every tappable entity carries a child mesh at 1.5× visual radius using the shared `hitMat` (`MeshBasicMaterial({ visible:false, depthWrite:false })`). Material-level invisibility, because `Raycaster` does not reliably skip `object.visible === false`. Verify against the pinned three version in hour one (`docs/three-upgrade.md`).
2. **Screen-space fallback** — when `pick()` misses, `pickNearest(pickables, forgivenessPx)` projects centres to screen space. `forgivenessPx` is always a difficulty-ramped value (Balloon Pop: `diff.lerp(90, 32)`), never a default.

### Parent gate

**Three fingers held anywhere on the canvas for 1.2 s**, 40 px movement tolerance, with a ring that starts filling at 400 ms so the parent gets feedback. Detected as a passive observer on the pointer stream — no DOM hot zone, no dead screen region. Region-independent, so Guided Access screen-region masking cannot disable it. Three simultaneous stationary contacts is a gesture toddlers essentially never produce. On completion, the three contributing pointer ids are suppressed for the rest of their lifetime and the loop pauses.

Panel contents (icon-only, largest first): **mute** (persisted `localStorage`), quality override auto/high/low (persisted), reset difficulty (in-memory), apply-update (when a SW is waiting), the build id, and a **broom = nuke** (unregister all SWs, delete all caches, reload). The broom must ship in build 1 or it can never rescue a later one — in standalone mode there is no address bar, so `?sw=off` is unreachable from the installed app.

---

## 5. Audio

### Lifecycle

The `AudioContext` is constructed **inside** the first gesture handler, never at module load. The unlock listener is capture-phase (so the first tile tap both unlocks and plays its own blip), bound to **both** `pointerdown` and `touchend`, and never removed.

**Liveness watchdog — the part that makes it survive an iPad.** iOS enters a non-standard `'interrupted'` state on screen lock, Siri, a call, or a Bluetooth route change, and after a few of these `resume()` resolves and `state` reports `'running'` while producing no sound.

```js
async function ensureAlive() {
  if (!ac) { build(); return; }
  const t0 = ac.currentTime;
  if (ac.state !== 'running') await ac.resume().catch(() => {});
  await delay(250);
  if (ac.state !== 'running' || ac.currentTime === t0) {
    await ac.close().catch(() => {});   // iOS caps live contexts; always close first
    build();                            // new context, rebuild chain + noise buffer
    reissueLoops();                     // restart tagged continuous loops
  }
}
```
Called on every unlock tap. `'interrupted'` and `'suspended'` are treated identically.

### Master chain

```
one-shots ──┐
            ├─► busGain ─► DynamicsCompressor(-12dB, knee 20, ratio 6, a 3ms, r 150ms) ─┐
loops ──────┴─────────────────────────────────────────(bypass, ≤ -20 dBFS)──────────────┤
                                                                                        ├─► highpass 120Hz ─► masterGain(0.8) ─► destination
```

Continuous loops bypass the compressor so every pop and chime does not audibly duck the engine drone in time with the child's taps. The 120 Hz high-pass exists because iPad speakers roll off hard below ~200 Hz — anything lower is inaudible or cone buzz, and buzz is the worst artifact available on a device held 30 cm from a toddler's face.

### API

```js
audio.play(name, { gain=1, rate=1, detune=0, pan=0, delay=0, tag='shell', priority=1 })
audio.loop(name, params) → { set(param, value), stop() }   // separate array; NEVER voice-stolen; max 2
audio.stopTag(tag)      // 30 ms ramp to zero, then stop + disconnect
audio.setMuted(bool)    // 80 ms ramp, never a step
```

`MAX_VOICES = 16` one-shots, counted as **live nodes**, not `play()` calls. At the cap, steal the oldest voice whose priority ≤ the new one's; `cheer` is priority 2 and is never stolen. Voices self-retire on a wall-clock `setTimeout` that disconnects and nulls every node — the audio analogue of geometry disposal. Per-recipe retrigger guard: 25 ms, plus ±60 cents random detune within 250 ms so four simultaneous pops read as a chord.

### Recipes (`sfx.js`) — all weight at 150–260 Hz

| recipe | construction |
|---|---|
| `pop` | sine 900 → **220 Hz** exponential over 70 ms; gain 0→0.9 in 4 ms → 0.001 in 90 ms; plus a 12 ms noise tick through a 2 kHz highpass. |
| `boing` | triangle 500 → 160 Hz over 350 ms, 14 Hz LFO ±40 cents on detune. |
| `chime` | sines at f, 2f, **3.01f** (the inharmonicity is what makes it a bell), gains 1/0.4/0.18, 900 ms decay. |
| `whoosh` | noise → bandpass 300 → 2400 → 400 Hz over 500 ms, Q 1.2. |
| `sparkle` | 6 pentatonic sine blips, 30 ms apart, 120 ms decay. |
| `thud` | sine 260 → 170 Hz over 120 ms + lowpassed noise body. Size comes from envelope, not from a low fundamental. |
| `mortar` | 200 Hz sine, 40 ms decay + noise transient. |
| `burst` | 180 ms noise through a resonant lowpass at 900 Hz Q 6 + a 230 Hz body. |
| `crackle` | **one pre-rendered noise `AudioBuffer`** whose grain pattern is baked into its own envelope — one source, not twelve. |
| `cheer` | 4 pentatonic notes (triangle + sine octave), 90 ms apart, with a `sparkle` tail. Priority 2. |
| `blip` | UI. Square through a 1.2 kHz lowpass, 50 ms. |
| `nudge` | **the only not-quite sound.** 400 Hz sine, 6 Hz vibrato, 150 ms, gain 0.25, quieter than any success sound. **Never descending, never dissonant, never a buzzer.** Unit-tested. |

`loops.js`: `engine` (two detuned saws → lowpass, both tracking `speed`, slow LFO wobble) and `swish` (filtered noise, amplitude and cutoff tracking velocity).

All notes come from a major-pentatonic ladder (`[0,2,4,7,9]` over C4) so nothing sounds sour however it stacks.

---

## 6. Particles, camera FX, quality

### Particles

One app-owned pooled system, allocated at boot, `group` re-parented into each scene, geometry and materials stamped `userData.shared`.

| pool | geometry | material | capacity |
|---|---|---|---|
| `flake` | `BoxGeometry(1,1,1)` | `MeshLambertMaterial`, `instanceColor` | 400 |
| `spark` | `SphereGeometry(0.5, 6, 4)` | `MeshBasicMaterial`, `AdditiveBlending`, `depthWrite:false`, `instanceColor` | 1200 |

Both `frustumCulled = false`, no shadows. State in flat `Float32Array`s with an integer free list; `mesh.count = activeCount` per frame. Fade by **scaling to zero** over the last 25 % of life (per-instance opacity would need a custom shader).

```js
particles.burst({ position, count, colors, kind:'flake'|'spark', spread:'sphere'|'cone'|'disc',
                  dir, speed:[a,b], size:[a,b], life:[a,b], gravity, drag, spin })
particles.trail({ position, rate, ...opts }) → { position, stop() }
particles.clear(); particles.setBudget(n)
```

**Overflow: never drop a burst, never cannibalise a live one.** If the free list is shorter than `count`, spawn what is free and scale the burst down — do not recycle live particles. Fireworks caps concurrent shells at 3 and sizes each burst against the remaining free list, so an earlier firework never blinks out mid-flight.

Instanced additive spheres replace Design B's `THREE.Points` entirely: point sprites are culled the instant their *centre* leaves the viewport (bursts visibly lose their outer particles at screen edges, exactly where children aim) and `ALIASED_POINT_SIZE_RANGE` is small on Apple GPUs.

Fireworks sets `night: true`, which swaps `applyStandardRig` for `applyNightRig` (hemisphere fill only, no key light) — a daytime key light on additive sparks is what turns fireworks into dull grey boxes.

### Camera FX

```js
ctx.cam.shake(amp, ms)   // amp clamped to 0.05 world units; all requests sum into one spring;
                         // 250 ms refractory; applied to ctx.world, never the camera
```
No FOV punch anywhere — scale the hero object instead. FOV punches on a screen held close are a nausea trigger for small children, and shaking the camera moves every tappable object under the child's finger at the exact moment they are most excited. `prefers-reduced-motion` disables shake globally.

### Quality tiers

Start at MEDIUM. Ring buffer of 90 frame `dt`s; ignore the first 30 frames after a switch; **clear the buffer on `visibilitychange → visible` and when the rotate hint clears**.

`refreshMs` = median frame interval over the first 60 frames after each switch. Slow threshold = `1.6 × refreshMs` (a fixed 20 ms threshold is inert on a 120 Hz iPad). If `refreshMs < 12`, the loop renders every other frame — 120 fps of trivial geometry only doubles heat in a fanless chassis a toddler is holding.

- `slowFrac > 0.20` → demote, 5 s cooldown.
- `slowFrac < 0.02` for 3 consecutive windows → promote; never within 10 s of a demotion; max 2 promotions per session.

| | HIGH | MEDIUM | LOW |
|---|---|---|---|
| max DPR | min(dpr, 2.0) | min(dpr, 1.5) | 1.0 |
| shadows | on, 2048 | on, 1024 | **off → blob shadows** |
| rim light | yes | no | no |
| particle budget | 100 % | 55 % | 25 % |
| `decor` | true | true | false |
| `seg(n)` | ×1.0 | ×0.75 | ×0.5 (min 3) |

**DPR applies immediately. Everything else applies only at a game switch**, inside the covered window (`quality.applyPending()`), because toggling `shadowMap.enabled` recompiles every material in the scene. `shadowMap.type` is set once at boot and never changed. Parent override freezes the tier and stops measurement.

---

## 7. Shell

### Home screen

`shell/home.js` implements the game contract (`id:'home', camera:'ortho'`). One code path for launch, teardown and quality application.

- **4×2 grid, no carousel, nothing scrolls.** Eight tiles all visible, ~240×250 CSS px each. `OrthographicCamera` down −Z, whole group tilted −12° on X so the icon meshes read as 3D. Each tile = a `roundedBox` plate in the game's accent + `icon(ctx)`, bobbing on a per-tile phase.
- **First tile is Balloon Pop.** Bright, instant, incapable of startling. Fireworks is second.
- Tiles use `commit` (down = press-in + blip, up = launch).
- **Attract loop:** after 6 s of no input, one tile at a time hops, scales and blips, cycling. **Any tap anywhere** — including between tiles — produces a small confetti puff. A 2-year-old handed a screen of pretty bobbing objects needs to be shown the affordance, and no tap may ever be dead.

### Transition

DOM curtain (eight vertical bars, `transform: translateY`, staggered 40 ms) — GPU-composited, so it keeps animating smoothly during the frame where we dispose and allocate heavily.

```js
async function switchTo(entry) {
  if (switching) return; switching = true;          // a toddler will double-tap two tiles
  input.enabled = false;
  audio.play('whoosh', { tag: 'shell' });
  const modP = entry.load();                        // start the dynamic import immediately
  await curtain.close();                            // ~320 ms
  teardownCurrent();                                // steps 1–9 below
  const mod = (await modP).default;                 // precached; resolves instantly offline
  buildNext(mod);
  renderer.compile(scene, camera);
  renderer.render(scene, camera);                   // warm frame, still covered
  await curtain.open();
  input.enabled = true; switching = false;
}
```

### Teardown sequence

1. `input.enabled = false`; `inputScope.dispose()` (releases captures, cancels drags).
2. `try { instance.dispose?.() } catch (e) { console.error(e) }` — never abort.
3. `res.disposeAll()` — timers, tweens, listeners, geo/mat/tex, `onDispose` callbacks.
4. `audio.stopTag(gameId)` — ramps voices **and loops** to zero, then disconnects.
5. `particles.clear()`; detach `particles.group`.
6. `teardownScene(scene)` — a manual stack walk (not `traverse`, which cannot prune) that skips any node or material with `userData.shared`.
7. `renderer.renderLists.dispose()`.
8. `quality.applyPending()`.
9. DEV: `leakCheck()` compares `renderer.info.memory.{geometries,textures}` against the boot baseline + `shared.count`; a positive delta warns with counts.

**Shared resources** (`engine/shared.js`, never disposed): the `toyMat` cache keyed `${hex}|${finish}` (uncapped — 40-odd Lambert/Phong materials is a rounding error; a DEV warning fires above 80 entries, signalling a game that should be cloning via `ctx.res.mat()` instead), digit geometries, the blob-shadow `CanvasTexture`, the noise `AudioBuffer`, the particle geometry/materials, `hitMat`. Shared materials are **immutable** — animate colour or opacity only on `ctx.res.mat(base.clone())`.

Every material a game will ever use must be instantiated inside `create()`, so all shader compilation happens behind the curtain.

### Rotate hint — soft, never punitive

Triggers on `aspect < 0.95` (not the orientation media query — Stage Manager and iPadOS windowing produce portrait *windows* on a landscape device, where "turn me sideways" is a dead end). The game **keeps rendering, keeps simulating, keeps its audio**; a translucent animated overlay shows a rotating tablet *and* an expanding-window glyph, and it auto-dismisses the instant the aspect recovers. Every scene lays out from `worldSafeRectAt`, so aspects from 0.95 to 2.4 letterbox rather than clip and the hint is genuinely a last resort. A CSS media query paints the overlay background on first paint so there is no flash before JS runs.

---

## 8. Art

### Palette (`src/art/palette.js` — the only place colour literals exist)

```js
export const PALETTE = {
  sky:0x8FD8FF, skyDeep:0x3AA9E6, twilight:0x2A2350, grass:0x7BD44A, sand:0xFFD98A,
  red:0xFF4D4D, orange:0xFF8C1A, yellow:0xFFD400, lime:0xA9E34B, green:0x38D66B,
  teal:0x18C6C6, blue:0x3B8CFF, indigo:0x7A5BFF, pink:0xFF5FA2, magenta:0xE64980,
  purple:0xB84DFF, brown:0xA9683F, cream:0xFFF3DC, ink:0x2E3440, white:0xFFFFFF,
};
export const TOY = [red, orange, yellow, green, teal, blue, indigo, pink, purple];
```

`tools/brand.mjs` imports this file directly (Node 24 reads ESM), so icons, manifest, boot screen and renderer clear colour cannot drift.

### Lighting

```js
applyStandardRig(scene, quality):
  HemisphereLight(0xBFE9FF, 0xFFE9C8, 0.45)
  DirectionalLight(0xFFFFFF, 0.70) @ (4,8,5), castShadow, mapSize = tier,
     ortho ±8, near 1 far 30, bias -0.0006, normalBias 0.02, radius 3
  DirectionalLight(0xFFD9F0, 0.25) @ (-5,3,-4)   // HIGH only, no shadow

applyNightRig(scene):
  HemisphereLight(0x2A2350, 0x120E28, 0.35)      // fill only; additive sparks provide the light
```

The 0.45/0.70 numbers are load-bearing: with `NoToneMapping`, peak irradiance lands near 1.05. Push to 1.9 and `0xFF4D4D` clips its red channel and drifts orange-white.

### Camera presets (`camera-rig.js`) — 1 unit ≈ 10 cm, Y-up

```js
table:  { fov:42, pos:[0,6.5,10],   look:[0,1.2,0]  }   // shape-sorter, memory, counting-zoo, color-mixer
tank:   { fov:40, pos:[0,2.5,11],   look:[0,1.5,0]  }   // fish-catch — FRONT view (glass, glare, surface, seaweed)
sky:    { fov:55, pos:[0,4,14],     look:[0,7,0]    }   // balloon-pop, fireworks
road:   { fov:52, pos:[0,3.2,7],    look:[0,1.5,-6] }   // silly-drive
ortho:  { type:'ortho', height:12, pos:[0,0,10]     }   // home
```

No `overhead` preset. Fish Catch is a front-viewed tank; an overhead camera cannot show a glass pane, a water surface, or vertical seaweed.

### Digits (`art/digits.js`)

`DIGIT_STROKES` is the whole authored asset: per digit, a list of `{type:'line', a, b}` / `{type:'arc', c, rx, ry, a0, a1}` in a 6×10 em box. Build: sample each stroke into 12–28 `Vector3`s → `CatmullRomCurve3` → `TubeGeometry(curve, seg, 0.62, 10, false)`, cap every end and joint with `SphereGeometry(0.62)`, merge to one `BufferGeometry` per digit. Fat rounded bendy-straw numerals that catch the soft shadows, with no hole authoring at all.

Cached at a **fixed mid tessellation**, independent of the quality tier — a shared never-disposed geometry whose tessellation depends on the tier active at first build is wrong for the rest of the session after a tier change.

### Animals (`art/animals.js`)

The largest single art task, feeding Memory Match and Counting Zoo. Each has a distinct silhouette *and* a distinct dominant colour (redundant coding is essential at this age), an `.idle(t)` and a `.react()`, and a synthesised `.voice`:

frog (green squash sphere, eye bumps, torus-arc mouth — ribbit) · cat (orange sphere, cone ears, whiskers — pitch-arc meow) · bee (yellow body, cylinder stripes, blurred wings — 220 Hz saw with 30 Hz AM) · duck (yellow spheres, box bill — square gated at 22 Hz) · owl (lathe egg, cylinder eye discs — two soft sine hoos) · pig (pink, cylinder snout, torus tail — bandpassed noise grunts) · elephant (grey, tube trunk, cone tusks — saw sweep through a lowpass) · ladybug (red hemisphere, dot spheres — sparkle shimmer).

**Ship four first** (frog, cat, bee, duck): enough for a 4-pair Memory board and all of Counting Zoo. Prototype two of them in week one — if primitives do not read as cute, two of eight games are compromised and you need to know immediately.

---

## 9. The eight games

Universal rules, enforced by the engine rather than by each game:

- **No negative feedback vocabulary.** No descending intervals, no head-shakes, no dimming, no removing a wrong answer. The only not-quite sound is `nudge`. Correction is always *additive attention on the right answer*.
- **Success = the child did the thing.** Speed feeds promotion only (`{fast:true}`); slowness never produces a struggle.
- **No celebration disables input.** Every celebration is skippable by any tap after 600 ms, hard-capped at 1.2 s, and taps during one always produce something (extra confetti, an animal hop, the next note up the ladder).
- Every game commits `diff.commit()` at its round/spawn boundary.

### 1. Balloon Pop *(vertical slice)*

Teardrop balloons (pinched sphere + cone knot + `TubeGeometry` string on a damped spring + a flat highlight) rise from below through a gradient sky with drifting cloud clusters. Spawner enforces `active >= 1`, always.

**Pops on `pointerdown` AND on `pointermove` crossing a balloon's forgiveness radius**, rate-limited to one pop per 90 ms per pointer. The universal toddler behaviour with a screen of targets is to smear a flat hand across them; a pointerdown-only game goes dead for the rest of that stroke.

Pop = 3-frame squash → `flake` confetti burst, `pop` recipe, chime walking up the pentatonic ladder within a 1.5 s window, `cam.shake(0.02, 120)`, every other balloon pulses 6 % away from the pop point. Taps on empty sky spawn a white expanding ring + `poof`. Escaping balloons rise with a happy whoosh and sparkle out.

| knob | L0 | Lmax |
|---|---|---|
| forgivenessPx | 90 | 32 |
| maxConcurrent | 2 | 7 |
| riseSpeed | 0.25 | 0.9 u/s |
| radius | 1.1 | 0.6 |
| sway | 0 | 0.6 u @ 0.5 Hz |
| spawnInterval | 2.4 s | 0.7 s |

Success: popped. Struggle: escaped untapped. (No "3 taps hit nothing" rule — a smear generates empty-sky hits by design.)

### 2. Fireworks *(vertical slice, `difficulty: null`)*

**Twilight, not night** — deep blue/violet with a lit horizon so the screen never approaches black. Silhouette skyline (flattened spheres + boxes with flickering window quads), a moon, a star field of small additive spark instances with per-instance twinkle phase.

Tap → rocket arcs to the unprojected tap point and bursts. Drag → a stream, one rocket per 180 ms. Up to 3 concurrent touches and 3 concurrent shells. Hold → the shell charges (size and particle count 1.0→1.9 over 1.2 s with a rising hum); discoverable by accident.

Patterns are pure functions returning velocity arrays: `sphere`, `ring`, `willow`, `palm`, `double`, `crackle`. **The first burst of a session is small and quiet**; loudness and shell size scale with continued engagement, never with the first touch. Summed gain of simultaneous bursts is capped; no burst exceeds ~40 % of the frame in near-white; no shake at all below sustained engagement. Idle rescue: no touch for 6 s → an ambient firework every 2.5–4 s.

Pond reflection (the same instance buffer drawn through a `scale.y = -1` matrix, opacity 0.22) is gated on `ctx.quality.decor`.

The adaptive module is not used at all — spectacle scales off tap frequency, and the shared quality governor handles frame time.

### 3. Memory Match *(vertical slice)*

Cards are rounded-rect `ExtrudeGeometry`; backs carry a raised primitive emblem, fronts parent an animal group so it flips with the card. 320 ms Y-rotation with `easeOutBack` plus a lift toward the camera.

**Ramp is 1 → 2 → 3 → 4 → 6 → 8 pairs (2×1, 2×2, 3×2, 4×2, 4×3, 4×4).** At level 0 both cards are the same animal and the child cannot lose — it is a "flip a thing and an animal appears" toy, which is the correct game for a 2-year-old. `gridForLevel(0)` returning 2×2 is a bug, and the test asserts the 1-pair floor.

`mismatchHideDelay` floors at **1.6 s at every level** — 0.9 s is an adult reaction-time number and shortening it teaches nothing. Difficulty comes from grid size and animal similarity. Taps during comparison are **dropped** (with a wobble acknowledgement, so no tap is dead) — a queued tap that fires afterwards reads as the board moving by itself. A tap on any third card immediately dismisses the mismatch.

Match = both rise, spin, two-note ascending chime, sparkles, then float to a collected row along the top (a numeral-free progress bar). Mismatch = `nudge` + a soft wobble + a gentle flip back. Success: an informed match. Struggle: 3 consecutive mismatches.

### 4. Counting Zoo

Same-species, same-colour animals hop into a paddock (mixed groups destroy the question). Below, plaques: a bright rounded-square with a white tubed numeral proud of it and a **dice-pip cluster** underneath. Plaques are ≥ 22 % of screen height.

**Level 0 shows exactly ONE plaque — the correct one.** Every tap is right. Two plaques is a coin flip for a child who cannot yet map numeral to quantity and it triggers the wrong-answer path on their first interaction. `choiceCount: 2` begins at level 1.

**The count-along is the real level-0 game**, and it runs once automatically at round start so the child sees the mechanic: tapping an animal makes it hop, play its voice, pop a star, light one pip, and sound the next ascending pentatonic note.

**Wrong answers add attention, never subtract it.** The correct plaque grows and sparkles while the others quietly shrink (never dim, never disappear), and the count-along parade runs. Round always ends correct.

Pips fade out only at the top levels — dot-matching → numeral recognition is the actual ramp. Knobs: `countRange` 1–2 → 1–5 (v1; extends to 10 with two-digit composition later), `choiceCount` 1 → 4, `distractorGap` far → adjacent, `pipsVisible`, `arrangement` row → scatter.

### 5. Fish Catch

Front-viewed tank: gradient back/side planes, a 12 %-opacity `MeshBasicMaterial` front pane with two rotated white glare quads (`MeshPhysicalMaterial` transmission is banned — 3× the frame cost for zero child-visible benefit), a CPU-displaced surface plane with ripple rings, sand, swaying seaweed, a bubbling chest, and a bucket at the right.

Fish: scaled sphere body + flattened cone tail/dorsal + eyes + torus lips, whole-body yaw plus 3× tail wag plus a stroke squash. Species: goldfish, guppy, angelfish, pufferfish (inflates to 1.6× with a squeaky-toy sound when the net comes within 2 units — every near-miss becomes a joke).

Net: torus hoop + cylinder handle + a **wireframe `ConeGeometry` bag** (a perfect net for zero cost) whose tip lags on a damped spring. **The hoop sits 1.2 hoop-radii above the touch point with the handle pointing down at the finger**, and the catch test uses the offset position — on a tablet the hand occludes a disc the size of the hoop, and the youngest children occlude it worst.

No speed gate on the scoop. A tap without a drag plays a lunge with a one-frame 1.5× radius, so tappers succeed too. Continuous `swish` loop tracking net speed is the single biggest feel win in the arcade. Bucket fills to 6, then tips over, pours the fish back with a giggle, and resets — endless, guilt-free, with a built-in celebration beat.

Knobs: `fishSpeed` 0.6→2.6, `fishCount` 3→9, `catchRadius` 1.6→0.7, `evasion` none→flee, `netLag` 0→0.18 s.

### 6. Shape Sorter *(simplified for v1)*

**v1: three shapes (circle, square, triangle), one face, `boxSpin` permanently 0.** Rotation is deferred to v2 as a top-of-ramp knob that any touch freezes and squares up. A rotating target plus a drag is the hardest compound task in the arcade and must be earned.

Box = `BoxGeometry` + edge rails + corner balls; holes are `shape.holes` on an `ExtrudeGeometry` face plate (no CSG), with the hole path being the solid's `outline()` scaled ×1.12, so a shape can never geometrically fail to fit. A darker inner box gives the holes depth. At low levels each hole wears a colour-matched torus ring so a 2-year-old can match on colour alone.

**Two-tap placement is first-class input, not a hint.** Tap a shape → it lifts, wobbles, plucks. Tap near a hole → it flies in and thunks. At level 0, tapping a shape at all flies it into its only hole. The drag path is unchanged for children who can drag; **dragged shapes are offset above the finger** by the engine convention.

Drop = 90 ms squash into the hole, `thunk` + the next note of a pentatonic run, a 14-particle rim sparkle, the whole box wiggles 6°. Wrong hole = a soft bounce-back-and-settle (no head-shake) + `nudge`, no penalty. Hints escalate: glow at `hintDelay`, magnetic halo at 20 s, auto-drift at 30 s. Every round terminates in success.

Knobs: `holesOnFace` 1→3 (v1), `snapPx` 140→55, `colorCue` on→off, `hintDelay` 2→8 s.

### 7. Silly Drive *(simplified for v1)*

Car fixed in Z, world translates toward it. Centreline `centerX(s) = A1·sin(s·f1) + A2·sin(s·f2 + φ)`; a fixed ring buffer of 48 four-unit segments rewrites its vertices on recycle — no allocation after init, no float drift.

**Steering — exactly one pointer steers: the most recent `pointerdown` inside the steering surface** (`y > 22 % of height`, keeping clear of the home button). It re-anchors on each new pointerdown; `userSteer` eases to 0 over 0.6 s on release.
- Anchored relative drag: `raw = clamp((px − anchor.x)/110, −1, 1)`, 12 px dead zone, `sign(raw)·|raw|^1.4`.
- Held-side fallback (for kids who press rather than drag): applies **only to that one pointer**, only in its first 4 s, only if it landed in the outer third.
- The big cartoon wheel in the ortho `overlay` rotates to `steer × 140°` — it teaches at a glance and grabbing it *is* idiom 1.
- `steer = clamp(userSteer + assist)`, assist 0.55 at L0 → 0.0 at max.

**The collision set is empty.** Props are placed by `hash(segIndex)` strictly outside the drivable band; lateral position is soft-clamped by a spring at `±(roadWidth/2 − 1.2)` with a rumble and dust on the shoulder. With zero input the car drives itself down the centreline and still collects centreline stars.

**v1 keeps: car (with eyes that look where you steer), road, stars, cows, trees/bushes/fences, sky, the star jar, and one silly event — the rainbow arch, spawned when the jar hits 6.** The tunnel, puddle, hot-air balloon and duck are cut. (The duck's "pass over it and it honks" reading was wrong for this audience anyway.)

Knobs: `speed` 6→16, `curveAmplitude` (0.6,0.3)→(4.5,2.2), `steerAssist` 0.55→0, `starLateralSpread` 0→wide, `roadWidth` 14→8, `starCollectRadius` 2.4→1.1.

### 8. Color Mixer *(heavily simplified for v1 — "Paint the Creature")*

**v1 ships free painting only: no target, no ghost, no frame meter, no target generation, no tolerance, no RGB/RYB distance metric.** A chunky lathe creature with eyes spins on a pedestal; paint pots sit in an arc; tapping (or dragging) a pot splashes colour; after any 4 splats the creature comes alive, blinks, jumps, spins and dances. The rinse bucket is oversized, permanently visible, and always one tap away. Tapping the creature makes it giggle and squash-jump.

This removes the weakest age-fit *and* the most complex logic in the project in one move, and it is what a 2-year-old actually plays. The matching game is a v2 feature gated above `level 0.3`.

Colour model, needed even for free painting: **RYB pigment space** with Gossett–Chen trilinear interpolation, so blue + yellow = green as every 3-year-old expects. Each splat moves the mix 40 % toward the pure pigment. **Value is clamped so it never drops below ~0.35** — paint gets richer, never muddy, so a toddler mashing the dark pot cannot "break" the toy. Black is not in the pot set in v1.

Splat = wet noise burst through a 3 kHz→400 Hz lowpass, squash-stretch along the impact axis, 12 droplet flakes, colour lerp over 350 ms.

When v2 adds the target: targets must be generated by **simulating a legal tap sequence**, never by sampling a colour, and the reachability brute-force test is a build gate. An unreachable target is an invisible fail state.

---

## 10. Build, PWA, delivery

### `vite.config.js`

```js
export default defineConfig({
  base: '/', appType: 'spa', publicDir: false,
  plugins: [icons(), manifest(), serviceWorker(), gzip()],
  build: {
    target: 'safari15.4', modulePreload: { polyfill: false }, cssCodeSplit: false,
    sourcemap: false, assetsInlineLimit: 0, reportCompressedSize: false,
    rollupOptions: { output: {
      manualChunks: { three: ['three'] },
      entryFileNames: 'assets/[name].[hash].js',
      chunkFileNames: 'assets/[name].[hash].js',
      assetFileNames: 'assets/[name].[hash][extname]',
    }},
  },
  esbuild: { target: 'safari15.4', legalComments: 'none' },
  optimizeDeps: { esbuildOptions: { target: 'safari15.4' } },
  server: { host: true, port: 5173, strictPort: true },
  preview: { host: true, port: 4173, strictPort: true },
  test: { environment: 'node', include: ['src/**/*.test.js', 'tools/**/*.test.js'] },
});
```

No `@vitejs/plugin-legacy`, no `terser`. `safari15.4` explicitly, because esbuild's default target emits syntax a 15.x iPad fails to parse — which manifests as a white screen with no error on a device you cannot debug from Windows.

### Manifest (`/app.webmanifest`)

```json
{ "id":"/", "name":"Arcade", "short_name":"Arcade", "start_url":"/", "scope":"/",
  "display":"standalone", "orientation":"landscape",
  "background_color":"#8FD8FF", "theme_color":"#8FD8FF",
  "icons":[ {"src":"/icons/icon-192.png","sizes":"192x192","type":"image/png","purpose":"any"},
            {"src":"/icons/icon-512.png","sizes":"512x512","type":"image/png","purpose":"any"},
            {"src":"/icons/maskable-512.png","sizes":"512x512","type":"image/png","purpose":"maskable"} ] }
```

iOS honors `short_name` (below `apple-mobile-web-app-title`), `display:standalone` (16.4+), `scope`, and `icons` (16.4+). It ignores `orientation` entirely — Rotation Lock and Guided Access are the real answer, and the soft rotate hint is the in-app fallback. No `shortcuts` (they need readable labels and long-pressing the icon leads to "delete app"), no `screenshots`.

### Icons and splash — zero image files in the repo

`tools/png.mjs` (~90 lines): RGBA `Uint8ClampedArray` → filter bytes → `zlib.deflateSync` → IHDR/IDAT/IEND with a CRC-32 table. Also exports a header parser used by `verify-dist`. `tools/brand.mjs` provides filled circle / rounded rect / gradient / polygon plus `drawLogo()`, using colours imported from `src/art/palette.js`.

Emitted: `apple-touch-icon-{180,167,152}.png`, `icon-{192,512}.png`, `maskable-512.png`, `favicon-32.png`. **Fully opaque, no self-applied rounding or gloss** (iOS applies its own mask; transparency composites onto black and looks broken). Injected via `transformIndexHtml`, never written literally into `index.html` — Vite's HTML pipeline resolves `href` at build time and errors on files that do not exist yet.

Splash: **named and generated by pixel dimensions** (`/splash/2388x1668.png`), landscape and portrait, for four modern iPad classes only. iOS silently ignores a startup image whose intrinsic pixel size does not match exactly, so `verify-dist` asserts each file's decoded PNG header matches its media query's `device-width × dpr`. The inline boot screen in `<head>` is the actual guarantee; the splash matrix is polish and may be deleted without consequence.

### Service worker

`tools/vite-plugin-sw.mjs`, in `generateBundle`: collect every emitted chunk and asset filename, add `/`, `/index.html`, `/app.webmanifest`, `/icons/*`, `/splash/*`; exclude `sw.js`, `*.map`, `*.gz`; **normalise every path with `p.split(path.sep).join('/')` and assert `/^\/[\w./-]+$/`**; sort; `BUILD_ID = sha256(list + content hashes).slice(0,12)`; substitute into `src/sw.js`; emit at the root of `dist` (root scope, unhashed name — both mandatory).

Content-derived `BUILD_ID` means a rebuild with no source changes produces byte-identical `sw.js`, so the browser's byte comparison is a no-op and no cache churn happens.

```js
const CACHE = `arcade-${BUILD}`;
const RELOAD = new Set(['/', '/index.html', '/app.webmanifest']);

self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const prev  = (await caches.keys()).filter(k => k !== CACHE).map(k => caches.open(k));
  let done = 0;
  try {
    for (const url of PRECACHE) {
      // reuse the previous cache's copy for content-hashed files: a one-line source
      // change then transfers a few KB, not the whole 2 MB
      let res = null;
      if (!RELOAD.has(url)) for (const c of await Promise.all(prev)) { res = await c.match(url); if (res) break; }
      if (!res) res = await fetch(new Request(url, RELOAD.has(url) ? { cache:'reload' } : undefined));
      if (!res.ok) throw new Error(url);
      await cache.put(url, res.clone());
      postProgress(++done, PRECACHE.length);
    }
  } catch (err) { await caches.delete(CACHE); throw err; }   // all-or-nothing preserved
})()));
```

`activate`: delete every other cache, `clients.claim()`.
`fetch`: GET + same-origin only; `mode === 'navigate'` → cached `/index.html`; otherwise cache-first with a 504 dead end. **No stale-while-revalidate, no runtime cache population, no cross-origin handling.** A captive portal can never inject content into a child's app.
`message`: `SKIP_WAITING`, `VERSION`.

### `pwa/register.js`

```js
if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !isSecureContext) return;
const hadController = !!navigator.serviceWorker.controller;   // ← the critical guard
navigator.serviceWorker.register('/sw.js', { scope:'/', updateViaCache:'none' }).then(reg => {
  ...
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;                  // claim() on first install must NOT reload
    reloading = true; location.reload();
  });
  const check = () => { if (navigator.onLine && Date.now() - last > 3600e3) { last = Date.now(); reg.update().catch(()=>{}); } };
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
});
```

Without `hadController`, `clients.claim()` reloads every brand-new install mid-boot — discarding the WebGL context and consuming the first audio-unlock gesture on the child's first impression. The one-hour throttle stops a standalone app from pinging the server on every app switch.

**Update policy.** Default: lazy — the new SW activates on the next cold launch, which on iOS is soon. `skipWaiting` is sent **only** when the child is on the home menu with no game mounted. Never mid-game: activation deletes the old cache while the loaded `index.html` still references old hashed chunks, so the next `import()` 504s and the screen goes blank. The parent panel exposes the build id and an explicit apply-update control.

### iOS storage realities

- A home-screen web app has **its own storage container**. The SW and cache from the Safari visit do not carry over — first launch from the icon is a cold network launch. README: *launch from the icon once, on wifi, and let the progress ring complete before relying on offline.* `main.js` renders that ring (procedural, no text) from the SW's install progress messages.
- Home-screen apps are exempt from ITP's 7-day script-storage eviction; bookmarked tabs are not. This is why installing matters.
- iOS may still purge under disk pressure; `install` is idempotent and re-runs on the next online launch.
- Precache total ≈ 1.5–2.5 MB.

### `docker/nginx.conf`

```nginx
server {
  listen 8080; listen [::]:8080; server_name _;
  root /usr/share/nginx/html; index index.html;
  charset utf-8; charset_types text/css application/javascript application/manifest+json;
  server_tokens off; access_log off; error_log /dev/stderr warn;

  gzip on; gzip_vary on; gzip_comp_level 6; gzip_min_length 1024; gzip_static on;
  gzip_types text/css text/javascript application/javascript application/manifest+json;

  set $csp "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  # add_header does NOT merge — a nested location with any add_header discards all
  # inherited ones. The repetition below is required, not redundant.
  add_header Content-Security-Policy $csp always;
  add_header X-Content-Type-Options "nosniff" always;
  add_header Referrer-Policy "no-referrer" always;
  add_header Permissions-Policy "geolocation=(), camera=(), microphone=(), payment=(), usb=()" always;
  add_header Cross-Origin-Opener-Policy "same-origin" always;

  location /assets/ {
    add_header Content-Security-Policy $csp always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    try_files $uri =404;
  }
  location ~ ^/(icons|splash)/ {
    add_header Content-Security-Policy $csp always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Cache-Control "public, max-age=604800" always;
    try_files $uri =404;
  }
  location = /sw.js {
    add_header Content-Security-Policy $csp always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Cache-Control "no-cache, must-revalidate" always;
    add_header Service-Worker-Allowed "/" always;
  }
  location = /index.html {
    add_header Content-Security-Policy $csp always;
    add_header Cache-Control "no-cache, must-revalidate" always;
  }
  location = /app.webmanifest {
    add_header Content-Security-Policy $csp always;
    add_header Cache-Control "no-cache, must-revalidate" always;
    default_type application/manifest+json;
  }
  location = /healthz { access_log off; default_type text/plain; return 200 "ok\n"; }
  location / {
    add_header Content-Security-Policy $csp always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Cache-Control "no-cache, must-revalidate" always;
    try_files $uri $uri/ /index.html;
  }
}
```

**There is no server-level `types { }` block.** nginx's `types` directive *replaces* the inherited MIME map rather than extending it, so declaring it at `server` level sends every `.js` as `application/octet-stream`, which Safari refuses for `<script type="module">` — a white screen in Docker only, never in dev. The one extension nginx might miss is handled by `default_type` in the `/app.webmanifest` location.

`no-cache` (revalidate), not `no-store`, on the three control files: `no-store` can prevent the browser keeping a copy for offline navigation fallback, and revalidation is all that is needed to defeat the stale-SW trap.

### `Dockerfile`

```dockerfile
# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
ENV NODE_ENV=production
RUN npm run build && node tools/verify-dist.mjs

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build --chown=101:101 /app/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
STOPSIGNAL SIGQUIT
```

`ENV NODE_ENV=production` is set **after** `npm ci` — before it, npm skips devDependencies and the build fails with "vite: not found". Final image ≈ 51 MB on disk, ≈ 23 MB to pull.

`docker-compose.yml`: `expose: ["8080"]` on the external `proxy` network, `read_only: true` with tmpfs on `/tmp`, `/var/cache/nginx`, `/var/run`; `cap_drop: [ALL]`; `no-new-privileges`; `mem_limit: 128m`; `pids_limit: 64`; capped json-file logging.

### Proxy (docs/proxy.md)

Four proxy-agnostic requirements: **root of its own hostname**; `Cache-Control` and `Content-Security-Policy` passed through unmodified; HTTPS (required for SW and standalone install); no proxy-level caching in front of `/sw.js`, `/index.html`, `/app.webmanifest`.

- **Traefik** — labels routing `Host(...)` to `loadbalancer.server.port=8080`. Do not add a `headers` middleware setting `Cache-Control` or CSP.
- **Caddy** — `arcade.example.com { encode zstd gzip; reverse_proxy arcade:8080 }`. Container must share the `proxy` network.
- **nginx-proxy-manager** — Forward to `arcade`:`8080`, **Cache Assets OFF** (it injects long `expires` on `.js`/`.html` and will pin the tablet to a stale build permanently), Advanced tab empty, Force SSL + HTTP/2 on.

---

## 11. Testing

**Test the pure logic exhaustively, test boot-and-offline once and seriously, verify the artifact mechanically, test nothing else.** No pixel diffs (GPU-nondeterministic, and the art is meant to churn), no CI frame rate (no runner resembles an A-series chip), no synthetic touch fidelity, no gameplay bots, no cross-browser matrix, no coverage target.

### Engine unit tests (the highest-value files — silent, cumulative bug classes)

- **`resources.test.js`** — every registered `dispose()` called exactly once; listeners removed; timers cleared; double `disposeAll()` is a no-op; a throwing `onDispose` does not abort the rest.
- **`particles.test.js`** — 100 k random burst/update cycles: `activeCount <= capacity`, free list has no duplicates, no index is simultaneously free and live, a burst never shrinks a live particle's life.
- **`input.test.js`** — synthetic pointer sequences: two-finger drag, `pointercancel` mid-drag, out-of-order `pointerup`, a resting pointer plus a moving one, a `visibilitychange` mid-drag. Assert exactly one drag lock exists and it is always released.
- **`audio.test.js`** (fake `AudioContext`) — a tagged loop survives 30 one-shots; `stopTag('game')` leaves `tag:'shell'` voices connected; every builder disconnects after its envelope; **no builder ever schedules gain above `MAX_GAIN`**; `setMuted(true)` yields zero scheduled gain across every recipe; no builder calls `resume()` itself; `nudge` is never louder than `cheer`.
- **`difficulty.test.js`** — a fresh instance is at level 0; zero `localStorage`/`sessionStorage`/`IndexedDB` access (spy the globals); 3 consecutive fast successes promote; the first two promotions jump 2 rungs; slowness alone never demotes; 3 consecutive struggles snap to 0; `stallMs` of simulated dt fires exactly one struggle per interval; level changes only inside `commit()`; an alternating success/struggle sequence of length 200 changes level at most twice; clamps at both ends; **advance a trial 19 s of dt, pause 10 min of wall time with zero dt, resume, assert `onTimeout` has not fired**.
- **`rng.test.js`** — seeded determinism; `shuffle` is a permutation for lengths 0–16; **200 k shuffles of `[0,1,2,3]` tallied across all 24 permutations, chi-square p > 0.001** (a ±3 % frequency band passes the naive Fisher–Yates bug it claims to catch).
- **`layout.test.js`** — `worldRectAt`/`worldSafeRectAt` for both perspective and orthographic cameras.

### Game logic tests

`memory-match`: `gridForLevel(0) === {cols:2, rows:1}`; for every level `cols*rows === pairs*2` and is even; exactly two of each face; the match state machine drops a third tap during comparison.
`counting-zoo`: `makeRound` puts the answer in `choices` exactly once; `choiceCount === 1` at level 0; 5 k fuzzed rounds with zero duplicated or missing answers; `pipLayout(n)` yields exactly `n` non-overlapping in-bounds points for 1–10; every rendered numeral is in `DIGIT_STROKES`.
`shape-sorter`: `outline(kind)` closed, non-self-intersecting, bounded; `holePath = outline × 1.12`; `composeRound` never produces two holes accepting the same shape and every spawned shape has a valid hole; `resolveSnap` boundaries.
`silly-drive`: fuzz 10 k steering sequences — lateral position **always** inside road bounds (the "cannot lose" requirement proven as an invariant); `propAt(segIndex)` is always outside the drivable band; `steerFromDrag` with a stationary pointer plus a moving pointer follows the moving one; stars always within reachable lateral range.
`balloon-pop` / spawner: cadence tightens monotonically; `maxConcurrent` never exceeded even with a 4 s `dt` spike; balloons reaped over a simulated 10-minute session.
`fish-catch`: overlap boundaries; fish never leave the tank under any velocity including a scoop impulse; restock keeps `count >= min`.
`color-mixer`: RYB corners; blue + yellow lands at hue 90–150°; value never drops below the clamp; each splat strictly reduces distance to the tapped pigment.

### `tools/verify-dist.mjs` (CI **and** inside `docker build`)

1. `dist/index.html`, `dist/sw.js`, `dist/app.webmanifest` exist.
2. `index.html` has every required `apple-*` meta, `viewport-fit=cover`, ≥ 1 `apple-touch-icon`.
3. Every icon/splash referenced by HTML or manifest exists **and its decoded PNG header dimensions match the declared `sizes`/media query**; every icon is fully opaque.
4. No file in `dist` contains `https?://` outside an explicit allow-list (`http://www.w3.org/` for SVG namespaces). Any other hit fails with the filename and 40 chars of context.
5. Precache list ↔ `dist` is bidirectional (mapping `/` → `index.html`): every entry exists, every `.js`/`.css` appears in the list. Every entry matches `/^\/[\w./-]+$/`.
6. **Gzipped budgets**: ≤ 200 KB gz per chunk, ≤ 900 KB gz total. (Raw-byte budgets fail on the `three` chunk immediately and get raised arbitrarily, at which point they mean nothing.)
7. Eight distinct game chunks exist; the entry chunk contains no per-game marker string.
8. `app.webmanifest` parses and has `name`, `short_name`, `start_url`, `scope`, `display`, ≥ 2 icons.
9. Structural lint: no banned material/`Points`/`renderer.render` in `src/games/`; no `three` import in any `logic.js` beyond the allow-list.

### `tests/e2e/boot.spec.js` (Playwright, WebKit, against the Docker container)

`main.js` dispatches **`arcade:shell-ready`** after DOM chrome and SW registration but *before* constructing the renderer, and **`arcade:gl-ready`** after. This decoupling means a GPU-less runner still proves the things that actually carry risk.

1. Boots — `arcade:shell-ready` within 10 s, zero `pageerror`, zero console errors.
2. Zero external requests — `context.route('**')` fails on any non-origin request.
3. A game mounts — tap the first tile, assert `arcade:gl-ready` for the game, then home. *(Skipped with an explicit message if WebGL2 is unavailable.)*
4. **Offline** — load, wait for `navigator.serviceWorker.controller`, `setOffline(true)`, reload, assert `arcade:shell-ready`, then tap a tile so a lazily-imported chunk resolves from cache. This is the only automated proof of the core promise.
5. Update safety — with a modified build served, the page keeps working while a new SW installs.

---

## 12. Build order

Each phase is independently verifiable. **Do not start the next phase until the previous one's "done" holds on the actual iPad where stated.**

### Phase 0 — Skeleton (≈1 day)
`package.json` (three pinned exact, lock committed), `.gitattributes`, `vite.config.js`, `index.html` with inline boot screen, `styles.css`, `src/art/palette.js`, `tools/clean.mjs`, `src/main.js` rendering one spinning procedural cube.
**Done:** `npm run dev`, the iPad on the LAN loads it over `http://192.168.x.x:5173`, the cube spins, no console errors, no rubber-band scroll, no pinch zoom, no long-press callout.

### Phase 1 — Delivery chain, end to end (≈2–3 days)
`tools/png.mjs`, `brand.mjs`, the four Vite plugins, `verify-dist.mjs`, `src/sw.js`, `pwa/register.js`, `pwa/install-guide.js`, `pwa/nuke.js`, `Dockerfile`, `docker/nginx.conf`, `docker-compose.yml`, `docs/proxy.md`, `tests/e2e/boot.spec.js`.
**Done:** `npm run check` passes; `docker run` serves on `localhost:8080` with correct `Content-Type: text/javascript` on `/assets/*.js` and correct `Cache-Control` on all four classes; the Playwright offline test passes; deployed behind the real proxy, added to the iPad home screen, launched from the icon once on wifi, then **airplane mode → cold launch → the cube spins**.
*This is the highest-risk unknown in the project and it is proven before a single game exists.*

### Phase 2 — Engine core (≈4 days)
`renderer.js` (incl. context-loss watchdog and the one-shot AA downgrade), `layout.js`, `loop.js`, `clock.js`, `timers.js`, `quality.js`, `resources.js`, `teardown.js`, `shared.js`, `tween.js`, `rng.js`, `dev-hud.js`, `app.js` with a two-dummy-scene router.
**Done:** `resources.test.js`, `rng.test.js`, `layout.test.js` green. 50 scripted switches between two dummy scenes show **zero** growth in `renderer.info.memory.geometries/textures`. `?debug=1` HUD shows fps, tier and `refreshMs` on the iPad; on a ProMotion device the loop caps at 60.

### Phase 3 — Input (≈3 days)
`input.js`, `picking.js`, `shell/chrome.js`, `shell/svg-icons.js`, `shell/parent-menu.js` (with mute, quality, reset, nuke), `shell/rotate-hint.js`.
**Done:** `input.test.js` green. On the iPad: four fingers produce four independent presses; a forearm resting on the glass does not block a finger drag; locking the screen mid-drag and returning leaves nothing stuck; the three-finger gate opens the panel with the ring feedback and never fires during play; the home button ignores a palm brush.

### Phase 4 — Audio (≈3 days)
`audio.js`, `sfx.js`, `loops.js`.
**Done:** `audio.test.js` green. On the iPad speaker at arm's length: every recipe is clearly audible with no cone buzz; a loop keeps running through 30 one-shots; lock the screen, unlock, tap → sound returns; trigger Siri, dismiss, tap → sound returns; connect AirPods mid-session, tap → sound returns.

### Phase 5 — Art kit (≈4 days)
`lighting.js`, `camera-rig.js`, `materials.js`, `shapes.js`, `outline.js`, `ground.js`, `sky.js`, `blob-shadow.js`, `digits.js`, `particles.js`, `particle-presets.js`, `camera-fx.js`. Plus **two animals** in `animals.js`.
**Done:** `particles.test.js` green. An art-bench dummy scene shows: no colour clipping on saturated hues at any tier, digits 0–9 legible and chunky, a 1200-spark additive burst holding frame rate at DPR 2, LOW-tier blob shadows reading as intentional, and both animals reading as cute to an actual adult who is not you. **If the animals do not read, stop and reconsider before Phase 8.**

### Phase 6 — Shell + difficulty (≈3 days)
`difficulty.js`, `difficulty-registry.js`, `games/registry.js`, `shell/home.js`, `home-tiles.js`, `shell/icons/*`, `transition.js`.
**Done:** `difficulty.test.js` green. Eight placeholder tiles with real icons; attract loop runs; launch/teardown cycles cleanly 50 times; `verify-dist` confirms eight distinct chunks and a clean entry chunk.

### Phase 7 — Vertical slice: Balloon Pop + Fireworks (≈5 days)
**Done:** both playable on the iPad in a real session with a real 2-to-3-year-old. Watch specifically: does a smear pop balloons? does the child find the fireworks by themselves? does the difficulty ramp visibly move (`?debug=1` shows the rung)? Tune the input thresholds and the ramp constants here, once, before six more games encode them.

### Phase 8 — Memory Match + Counting Zoo (≈6 days)
Finish `animals.js` to four species. Both games.
**Done:** the 1-pair Memory floor is reachable and winnable by a 2-year-old; Counting Zoo level 0 (one plaque + count-along) works; both logic test suites green.

### Phase 9 — Fish Catch + Shape Sorter + Silly Drive + Color Mixer (≈9 days)
In that order — cheapest and most reusable first.
**Done:** all logic suites green, including Silly Drive's road-bounds and prop-placement invariant fuzzes.

### Phase 10 — Polish and hand-off (≈3 days)
Splash images, `README.md`, `docs/ipad-setup.md`, `docs/three-upgrade.md`, `docs/contract.md`, a tuning session with both children, final `npm run check` + `docker compose up -d --build`.

**Honest total: 9–11 weeks of focused work**, dominated by art iteration (build → deploy → watch a child → change), which is unbounded by nature. The simplifications in §9 (Color Mixer to free-paint only, Silly Drive to one silly event, Shape Sorter to three shapes with no rotation, Counting Zoo capped at 5) remove roughly two weeks and the three highest-frustration surfaces. Add them back in v2 with a child in front of you.

---

## 13. Verification

### Windows dev loop

```powershell
npm install
npm run dev                 # http://localhost:5173 and http://<LAN-IP>:5173
npm run test                # vitest run
npm run check               # test + build + verify-dist
npm run docker:build        # docker build -t arcade:local .
npm run docker:run          # docker run --rm -p 8080:8080 --name arcade-local arcade:local
npm run test:e2e            # playwright, WebKit, against :8080
```

One-time firewall rule (elevated, Private profile only):
```powershell
New-NetFirewallRule -DisplayName "Vite dev 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Profile Private -Action Allow
```

**LAN HTTP has no service worker, and that is deliberate** — `register.js` is gated on `import.meta.env.PROD`, so a dev SW can never install on the family iPad and pin a half-finished build. Game feel, art and touch go through `npm run dev` on the iPad. Service worker, offline, install, icons and standalone chrome go through `http://localhost:8080` in Edge against the Docker image (`localhost` is a secure context) and then through the real deployment. `npm run preview` is **not** a substitute — Vite's preview server sends different headers than nginx, and the headers are the whole point.

There is no remote-debug path from Windows to iOS Safari. `?debug=1` mounts the on-screen console (window errors, unhandled rejections, `console.error/warn`, fps, DPR, `renderer.info`, live pointer overlay). Build it in Phase 2, not later.

### Header spot-check against the container

```powershell
curl.exe -sI http://localhost:8080/index.html      # Cache-Control: no-cache, must-revalidate
curl.exe -sI http://localhost:8080/sw.js           # no-cache + Service-Worker-Allowed: /
curl.exe -sI http://localhost:8080/app.webmanifest # application/manifest+json + no-cache
curl.exe -sI http://localhost:8080/assets/         # (a real hashed file) text/javascript + immutable
curl.exe -s  http://localhost:8080/healthz         # ok
```
The `text/javascript` check is not optional — an `application/octet-stream` here is a white screen in production only.

### End-to-end on the actual iPad

1. Deploy: `docker compose up -d --build` behind the proxy; confirm `https://arcade.example.com/healthz`.
2. Open the URL in **Safari** (not Chrome). The install guide appears (this is the only text in the product, and the child's launch path can never reach it). The arrow points **up**, toward iPad Safari's top toolbar Share button.
3. Share → Add to Home Screen → Add. Confirm the icon is the procedural mark, opaque, not a white square.
4. **Launch from the icon, on wifi, and wait for the progress ring to complete.** This is the launch that populates the standalone container's cache.
5. Confirm standalone: no address bar, no tabs, edge-to-edge canvas, status bar legible over the scrim.
6. **Airplane mode. Force-quit from the app switcher. Relaunch from the icon.** The home screen appears; every one of the eight tiles launches its game. This is the product promise; if it fails, nothing else matters.
7. Rotate to portrait: the soft hint appears, the game keeps running and keeps its audio, and it clears the instant you rotate back.
8. Lock the screen for two minutes mid-game, unlock, tap: audio returns, the scene is live (or the app has reloaded to the home screen — both are acceptable, a frozen screen is not).
9. Three-finger hold anywhere for 1.2 s: the ring fills, the panel opens. Mute works. The build id matches the deployed one. The broom reloads to a clean install.
10. Redeploy a one-line change; on wifi, launch, wait 5 s, force-quit, relaunch; the build id in the panel has changed.
11. Lock the tablet down per `docs/ipad-setup.md`, in this order: **hold in landscape → Control Centre → Rotation Lock**; **Settings → Display & Brightness → Auto-Lock → Never**; **Settings → Accessibility → Guided Access → on, set a passcode**; then launch Arcade, triple-click, **Options → Motion OFF** (this is what actually disables rotation — Guided Access does not pin orientation on its own), **Touch ON, Volume Buttons ON, do not disable screen regions**, Hardware Buttons off.
12. Hand it to the child. Watch, do not coach. Note every moment they tap and nothing happens.

---

## 14. Decisions we made and why

**Lazy per-game chunks, with metadata and tile icons in the entry chunk.** Everything is precached, so this saves nothing on first load. It is an *update-reliability* feature: with a monolith, changing one balloon constant invalidates the whole 250 KB gz bundle, and on a tablet iOS may suspend before the fetch completes. Splitting also makes "a game allocates nothing until entered" structural rather than a code-review convention. The catch is that the home screen needs `accent`/`icon`/`camera` from every game, which would force static imports and silently hoist all eight into the entry chunk — so metadata and icon builders live in `registry.js` and `shell/icons/`, and `verify-dist` asserts the chunks are actually separate.

**Integer difficulty rungs with fast-up, faster-down, and a hard rescue.** A float ramp cannot index `grid: [[2,1],[2,2],...]` tables; integer rungs can express both. The tuning is the part that matters: the ramp's job is to find the child's level in under a minute, not to model progression. Nothing persists, so a slow ramp is repaid in full every session — a 5-year-old must reach their ceiling in ~8 outcomes. Over-demoting costs nothing; under-demoting costs the child. Hence: promote on 3 consecutive fast successes with a 2-rung boost for the first two promotions, and snap straight to level 0 on 3 consecutive struggles.

**Three games get a level-0 *mode*, not a level-0 *parameter*.** Memory Match, Counting Zoo and Color Mixer have categorical cognitive floors. A 2-year-old cannot hold a card location in working memory, map a numeral to a quantity, or reason about a target colour at *any* parameter setting — "an easier version of a task they cannot do" just fails more slowly. So: Memory's floor is one pair (guaranteed win), Counting Zoo's floor is one plaque plus the count-along, and Color Mixer v1 is free painting with no target at all. Same art, same code path, one boolean.

**A shared instanced particle system with an additive variant — no `THREE.Points` anywhere.** Point sprites are culled when their *centre* leaves the viewport, so fireworks visibly lose their outer particles at screen edges — exactly where children aim — and Apple GPUs cap point size. Instanced additive spheres have neither problem, reuse a pre-compiled program, and let one pool serve all eight games. Fireworks gets a night light rig and 1200 spark instances; the daytime key light on additive sparks is what would otherwise turn fireworks into grey boxes.

**Reload is the guaranteed recovery from context loss; restore is only the fast path.** On iPadOS `webglcontextrestored` frequently never fires. A 3 s timer to `location.reload()` costs nine lines and is the difference between a session reset (which is the required difficulty behaviour anyway) and a child staring at a frozen screen they cannot escape under Guided Access.

**The audio context is watched for liveness, not just for state.** iOS reports `'running'` while producing silence after enough interruptions. Every reward in this product is audio, so a silent arcade is a broken arcade — and the failure is completely invisible on a Windows dev machine. Checking that `currentTime` actually advances, then closing and rebuilding, is the only reliable fix.

**Rate-limit sound, never events.** Two rules were in direct conflict: "12 taps/second, overflow dropped silently" and "nothing the child does is ever ignored". The second wins. The visual response is already pooled and capped so it cannot run away; the compressor and the 25 ms retrigger guard are the correct anti-mush mechanism. Intermittent unresponsiveness at the peak moment of excitement is the worst possible feel for this audience.

**Press for feedback, pointerup for commitment — but only where something is committed.** Zero-latency `press` is right for balloons and fireworks, where nothing can be wrong. It is wrong for an answer: a finger resting on a numeral while the child is still looking at the animals has just answered, with no way to change their mind. So answer games light up instantly on down and commit on up, and sliding off cancels silently.

**Home button top-right, parent gate on three fingers anywhere.** Bottom-left is the palm rest and Silly Drive's steering surface; the bottom edge is the home-indicator swipe; the top edge is Notification Centre and the status bar; top-left is the iPadOS window controls. That leaves top-right, offset below the bar. The parent gate has no DOM hot zone at all — an invisible 80 px strip across the top would kill "tap anywhere on the sky" in the two games built on it, and a region-based gesture breaks if the parent uses Guided Access screen-region masking. Three stationary contacts is a gesture toddlers essentially never produce, and a ring that starts filling at 400 ms tells the parent it is working.

**Sky-blue brand everywhere, including the launch screen.** Two designs disagreed (dark purple vs. sky blue). A dark launch flashing to a bright blue app, dozens of times a week, in a dim room, reads as a crash-and-restart. The arcade is a daytime toy; the launch screen should be the colour it opens on. The status bar stays legible via a 28pt top scrim.

**Hand-written service worker, hand-written PNG encoder.** Our caching problem is the simplest that exists — one origin, no runtime data, every byte known at build time, and a requirement that the network is never touched. Workbox's entire value is runtime caching strategies we do not have; ~15 transitive packages to replace 70 lines we need to be able to read at 2 am, on a failure mode whose symptom is "an iPad in another house is stuck on an old build". Same argument for `sharp`/`node-canvas`: 90 lines over `node:zlib` versus a native build step in the Docker build stage.

**Total production dependencies: 1. Total dev dependencies: 3.**