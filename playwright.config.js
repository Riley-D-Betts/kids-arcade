import { defineConfig, devices } from '@playwright/test';

// Two projects, for one specific reason.
//
// WebKit is the target: this project's entire risk profile is Safari-specific,
// and a Chromium-only pass would give false confidence about exactly the
// failures that matter. Everything runs there.
//
// EXCEPT audio. Playwright's headless WebKit build ships without Web Audio at
// all — `window.AudioContext` is undefined, so createAudio() correctly
// degrades to a no-op and there is nothing to assert. The audio LIFECYCLE
// (voice accounting, the retrigger guard, mute, loops, per-game teardown) is
// engine-agnostic, so it runs under Chromium where a real AudioContext exists.
//
// Neither project can reach the failure this engine is really built for:
// WebKit reporting `state === 'running'` while producing silence. That only
// happens after real system interruptions — a screen lock, Siri, AirPods
// changing the hardware sample rate — and stays a documented on-device check
// in docs/ipad-setup.md.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    // Host-published port. The container itself still listens on 8080 inside;
    // only the mapping changed, so nothing about the tunnel setup moves.
    baseURL: 'http://localhost:8088',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'webkit',
      testIgnore: /audio\.spec\.js/,
      use: { ...devices['iPad (gen 7) landscape'] },
    },
    {
      name: 'chromium-audio',
      testMatch: /audio\.spec\.js/,
      use: {
        ...devices['iPad (gen 7) landscape'],
        browserName: 'chromium',
        // Chromium blocks AudioContext.resume() outside a gesture by default.
        // We want that policy active — it is the thing audio.js is written
        // around — so no autoplay flags here.
      },
    },
  ],
});
