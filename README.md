# Arcade

A small arcade of Three.js games for children aged 2–5. Runs fullscreen on an
iPad, works with no internet, and is self-hosted.

Everything you see is drawn from Three.js primitives and every sound is
synthesised at runtime. There are no model files, image files, audio files or
web fonts in this repository — only code.

**Design rules, in order of importance:**

- No reading anywhere. Navigation is pictures.
- No fail states, no game over, no punishing timers, no lives.
- No ads, no network calls at runtime, no analytics, no telemetry.
- No way for a child to leave the app on their own.
- Difficulty finds the child's level within a minute and resets each session.

## Status

| Phase | | |
|---|---|---|
| 0 | Skeleton, iOS shell, palette | done |
| 1 | Delivery chain: icons, manifest, service worker, Docker, Cloudflare | done |
| 2 | Engine core | done |
| 3–6 | Input, audio, art kit, shell + difficulty | done |
| 7 | Balloon Pop + Fireworks | done |
| 8–9 | The other six games | done |
| 10 | Polish and on-device tuning | next |

Full design: `docs/superpowers/specs/2026-08-05-kids-arcade-design.md`.

## Develop

```powershell
npm install
npm run dev            # localhost:5173, plus your LAN IP for the iPad
npm run test           # vitest
npm run check          # test + build + verify-dist
npm run docker:build
npm run docker:run     # localhost:8088
```

To reach the dev server from the iPad, allow the port once (elevated, Private
profile only):

```powershell
New-NetFirewallRule -DisplayName "Vite dev 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Profile Private -Action Allow
```

**The dev server deliberately has no service worker.** Registration is gated on
`import.meta.env.PROD`, so a half-finished build can never install itself onto
the family iPad, where there is no address bar to escape from.

That means the split is:

- **Game feel, art, touch** → `npm run dev`, on the iPad, over the LAN.
- **Service worker, offline, install, icons, standalone chrome** →
  `npm run docker:run` and `http://localhost:8088` (localhost is a secure
  context, so the worker registers), then the real deployment.

`npm run preview` is **not** a substitute for the Docker run. Vite's preview
server sends different headers than nginx, and the headers are the entire point.

There is no remote-debug path from Windows to iOS Safari, so add `?debug=1` for
an on-screen console (errors, fps, DPR, renderer stats, live pointer overlay).

## Deploy

```powershell
docker compose up -d --build
```

The container serves plain HTTP on 8080 and publishes **no host port** —
cloudflared reaches it over a private Docker network. See `docs/cloudflare.md`
for the tunnel config and, importantly, the handful of Cloudflare features that
silently break an offline PWA.

Then follow `docs/ipad-setup.md` on the tablet.

## How it is put together

One `WebGLRenderer` and one canvas live for the whole app. Creating and
destroying a WebGL context per game is a known iOS crash vector, and the kids
switch games dozens of times without reloading. Each game gets a fresh `Scene`
and a `ResourcePool` that every disposable object registers with, so teardown is
mechanical rather than a code-review convention.

Games are lazy `import()` chunks; their metadata and home-screen icons stay in
the entry chunk. `verify-dist` asserts the chunks are genuinely separate rather
than nominally so.

`tools/verify-dist.mjs` runs inside `docker build`, not just in CI. Every check
in it corresponds to a failure that is invisible on the dev machine and only
appears on an iPad, usually with wifi off, usually days later.
