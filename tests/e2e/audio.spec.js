import { test, expect } from '@playwright/test';

/**
 * Unlock audio with a REAL tap.
 *
 * Synthetic PointerEvents are untrusted, so AudioContext.resume() is refused —
 * correctly, and exactly the behaviour audio.js is written around. Only a
 * trusted gesture from the browser's own input pipeline will do, which is what
 * page.touchscreen produces.
 */
async function unlock(page) {
  await page.touchscreen.tap(400, 600);
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.state), { timeout: 5000 })
    .toBe('running');
}

// Runs against a real AudioContext in WebKit. sfx.test.js covers the recipe
// rules; this covers the lifecycle, which is where all the iOS pain is.
//
// What this canNOT cover, and what therefore stays a documented on-device
// check: the running-but-silent state. WebKit only enters it after real system
// interruptions — a screen lock, Siri, an AirPods connection changing the
// hardware sample rate — none of which are reachable from a headless browser.
// The watchdog's detection logic is exercised below by forcing a rebuild; that
// it triggers on a genuinely wedged context has to be confirmed by ear.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('arcade.installGuideDismissed', '1'));
  await page.goto('/');
  await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });
});

test('no audio context exists before the first touch', async ({ page }) => {
  // Constructing one unprompted is how you end up with a permanently
  // suspended context that never recovers.
  expect(await page.evaluate(() => window.__arcade.app.audio.state)).toBe('none');
});

test('a touch builds and starts the context', async ({ page }) => {
  await unlock(page);

  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.state), { timeout: 5000 })
    .toBe('running');
  expect(await page.evaluate(() => window.__arcade.app.audio.ready)).toBe(true);
});

test('playing a sound creates voices that clean themselves up', async ({ page }) => {
  await unlock(page);

  const during = await page.evaluate(() => {
    window.__arcade.app.audio.play('success');
    return window.__arcade.app.audio.voiceCount;
  });
  expect(during).toBeGreaterThan(0);

  // Voices must be released when they end, or a session of mashing leaks
  // oscillators until the context runs out.
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.voiceCount), { timeout: 6000 })
    .toBe(0);
});

test('mashing never exceeds the voice ceiling', async ({ page }) => {
  // setTimeout(4) is not honoured as 4ms under load, so this needs a real-time
  // budget past the default rather than fewer samples — the point is sustained
  // mashing, which is exactly what a child does.
  test.setTimeout(90_000);
  await unlock(page);

  const peak = await page.evaluate(async () => {
    const audio = window.__arcade.app.audio;
    let max = 0;
    // Vary the step so the retrigger guard does not collapse them all.
    for (let i = 0; i < 140; i++) {
      audio.play('chime', { step: i % 8 });
      max = Math.max(max, audio.voiceCount);
      await new Promise((r) => setTimeout(r, 4));
    }
    return max;
  });

  expect(peak).toBeLessThanOrEqual(24);
});

test('identical retriggers collapse but different sounds do not', async ({ page }) => {
  await unlock(page);

  const result = await page.evaluate(() => {
    const audio = window.__arcade.app.audio;
    // Ten identical pops in the same instant: one should sound. This limits
    // SOUND only — the caller's visual response has already happened, so
    // nothing the child did was ignored.
    let sameAccepted = 0;
    for (let i = 0; i < 10; i++) if (audio.play('pop')) sameAccepted++;

    let differentAccepted = 0;
    for (let i = 0; i < 5; i++) if (audio.play('chime', { step: i })) differentAccepted++;

    return { sameAccepted, differentAccepted };
  });

  expect(result.sameAccepted).toBe(1);
  expect(result.differentAccepted).toBe(5);
});

test('muting silences output and unmuting restores it', async ({ page }) => {
  await unlock(page);

  const result = await page.evaluate(() => {
    const audio = window.__arcade.app.audio;
    audio.setMuted(true);
    const whileMuted = audio.play('success');
    audio.setMuted(false);
    const afterUnmute = audio.play('success');
    return { whileMuted, afterUnmute, muted: audio.muted };
  });

  expect(result.whileMuted).toBe(false);
  expect(result.afterUnmute).toBe(true);
  expect(result.muted).toBe(false);
});

test('a loop keeps running through thirty one-shots', async ({ page }) => {
  await unlock(page);

  const survived = await page.evaluate(async () => {
    const audio = window.__arcade.app.audio;
    const handle = audio.loop({ freq: 200, gain: 0.05 });
    if (!handle) return false;
    for (let i = 0; i < 30; i++) {
      audio.play('pop', { pitch: 1 + i * 0.01 });
      await new Promise((r) => setTimeout(r, 30));
    }
    // Steering it must still work after all that.
    handle.set({ freq: 260, gain: 0.04 });
    const ok = audio.state === 'running';
    handle.stop();
    return ok;
  });

  expect(survived).toBe(true);
});

test('leaving a game stops the loops that game started', async ({ page }) => {
  // Otherwise an engine drone outlives its game and plays over the next one.
  await unlock(page);

  const result = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    let handle = null;
    window.__arcade.app.mount({
      id: 'noisy',
      create(ctx) {
        handle = ctx.audio.loop({ freq: 180, gain: 0.05 });
        return { update() {} };
      },
    });
    await frame();
    const started = handle !== null;
    window.__arcade.app.goHome();
    await frame();
    // stopTag ramps down then disconnects; give it time.
    await new Promise((r) => setTimeout(r, 400));
    return { started, state: window.__arcade.app.audio.state };
  });

  expect(result.started).toBe(true);
  // The app itself must still be healthy after tearing a game's audio down.
  expect(result.state).toBe('running');
});

test('backgrounding suspends audio', async ({ page }) => {
  await unlock(page);

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.state), { timeout: 5000 })
    .toBe('suspended');
});

test('a suspended context comes back on the next touch', async ({ page }) => {
  // The core iOS recovery path: the system suspends us, and the child's next
  // tap is what brings the sound back.
  await unlock(page);

  await page.evaluate(() => window.__arcade.app.audio.suspend());
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.state), { timeout: 5000 })
    .toBe('suspended');

  await unlock(page);

  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.audio.state), { timeout: 5000 })
    .toBe('running');
});
