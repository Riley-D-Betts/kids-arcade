import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('arcade.installGuideDismissed', '1'));
  await page.goto('/');
  await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });
  await page.waitForTimeout(500); // boot screen clears
});

test('the home screen shows a tile for every game', async ({ page }) => {
  const result = await page.evaluate(() => {
    const scene = window.__arcade.app.debugScene();
    let tiles = 0;
    scene.traverse((o) => {
      if (o.userData?.game) tiles++;
    });
    return { current: window.__arcade.app.current, tiles, games: window.__arcade.games.length };
  });
  expect(result.current).toBe('home');
  expect(result.tiles).toBe(result.games);
  expect(result.tiles).toBe(8);
});

test('the home button is hidden on the home screen', async ({ page }) => {
  // There is nowhere to go back to, and an inert button invites a tap that
  // does nothing — which teaches a child the controls are unreliable.
  expect(await page.evaluate(() => document.getElementById('home').hidden)).toBe(true);
});

test('tapping a tile launches its game and shows the home button', async ({ page }) => {
  await page.evaluate(() => window.__arcade.launch('balloon-pop'));
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.current), { timeout: 8000 })
    .toBe('balloon-pop');
  expect(await page.evaluate(() => document.getElementById('home').hidden)).toBe(false);
});

test('the home button returns to the home screen', async ({ page }) => {
  await page.evaluate(() => window.__arcade.launch('fireworks'));
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.current), { timeout: 8000 })
    .toBe('fireworks');

  await page.evaluate(() => {
    const btn = window.__arcade.home.element;
    btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true }));
    btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, bubbles: true }));
  });

  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.current), { timeout: 8000 })
    .toBe('home');
  expect(await page.evaluate(() => document.getElementById('home').hidden)).toBe(true);
});

test('every game chunk loads and mounts', async ({ page }) => {
  // Eight separate lazy imports, each of which could fail independently.
  const results = await page.evaluate(async () => {
    const out = [];
    for (const id of window.__arcade.games) {
      await window.__arcade.launch(id);
      out.push({ id, mounted: window.__arcade.app.current });
      await window.__arcade.goHome();
    }
    return out;
  });

  for (const r of results) {
    expect(r.mounted, `${r.id} failed to mount`).toBe(r.id);
  }
});

test('a game chunk that fails to load falls back to the home screen', async ({ page }) => {
  // A child must never be stranded on a blank screen with nothing to touch.
  const current = await page.evaluate(async () => {
    await window.__arcade.launch('no-such-game');
    return window.__arcade.app.current;
  });
  expect(current).toBe('home');
});

test('50 launch and teardown cycles leak no GPU objects', async ({ page }) => {
  // 58 real launches, each through the 220ms transition wipe, so this needs a
  // budget well past the default. The wipe is deliberately not bypassed: it is
  // part of the mount path a child actually exercises.
  test.setTimeout(180_000);

  const report = await page.evaluate(async () => {
    const { launch, goHome, stats, games } = window.__arcade;
    const frame = () => new Promise((r) => requestAnimationFrame(r));

    // Warm every chunk and the shared caches to STEADY STATE before taking a
    // baseline, because an app-lifetime cache still filling on cycle 30 is
    // indistinguishable from a leak.
    //
    // Three passes. Traced directly: the geometry count goes 28, 29, 29, 29
    // across four passes and never moves again, and measuring each of the
    // eight games in isolation after warmup gives a delta of exactly zero for
    // every one. Two passes took the baseline right on the boundary.
    for (let pass = 0; pass < 3; pass++) {
      for (const id of games) {
        await launch(id);
        await frame();
        await goHome();
        await frame();
      }
    }

    const before = stats();
    for (let i = 0; i < 50; i++) {
      await launch(games[i % games.length]);
      await frame();
      await goHome();
    }
    await frame();
    const after = stats();
    return { before, after };
  });

  expect(report.after.geometries).toBeLessThanOrEqual(report.before.geometries);
  expect(report.after.textures).toBeLessThanOrEqual(report.before.textures);
});

test('difficulty resumes below where it was left, within a session', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    await window.__arcade.launch('balloon-pop');
    await frame();

    // Reach into the live game's difficulty through a probe mount instead of
    // guessing: mount a module that reports what ctx.diff it was handed.
    const app = window.__arcade.app;
    let first = null;
    app.mount({
      id: 'balloon-pop',
      difficulty: { levels: 5 },
      create(ctx) {
        for (let i = 0; i < 9; i++) {
          ctx.diff.success();
          ctx.diff.commit();
        }
        first = ctx.diff.level;
        return { update() {} };
      },
    });
    await frame();
    await window.__arcade.goHome();
    await frame();

    let second = null;
    app.mount({
      id: 'balloon-pop',
      difficulty: { levels: 5 },
      create(ctx) {
        second = ctx.diff.level;
        return { update() {} };
      },
    });
    await frame();
    return { first, second };
  });

  expect(result.first).toBeGreaterThan(0);
  // One rung below where they left off: the child has been away and the game
  // re-explains itself, so an easy first round on return costs nothing.
  expect(result.second).toBe(result.first - 1);
});
