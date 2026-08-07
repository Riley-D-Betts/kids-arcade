import { test, expect } from '@playwright/test';

// Needs a real GL context, so it runs here rather than in vitest.
//
// This is the test the whole ResourcePool design exists to pass. The kids
// switch games dozens of times without reloading, and a leak of a few
// geometries per launch becomes a jetsammed WebContent process on a 4GB iPad
// within one session — which presents as the app vanishing mid-play, with no
// error anywhere.

test.describe('engine', () => {
  test('50 scene switches leak no GPU objects', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });

    const report = await page.evaluate(async () => {
      const { mountDummy, stats } = window.__arcade;
      const frame = () => new Promise((r) => requestAnimationFrame(r));

      // Warm up: the first mount of each scene compiles shader programs and
      // populates the shared material/texture caches. Those are legitimately
      // retained for the life of the page and must not count as a leak.
      for (let i = 0; i < 4; i++) {
        mountDummy(i);
        await frame();
        await frame();
      }

      // Measure with NOTHING mounted, both times. Comparing two mounted states
      // would only be valid if they were the same scene — the dummies hold
      // very different object counts (12 geometries vs 2), so an empty
      // baseline is the only honest comparison.
      window.__arcade.app.unmount();
      await frame();
      const before = stats();

      for (let i = 0; i < 50; i++) {
        mountDummy(i);
        await frame();
      }

      window.__arcade.app.unmount();
      await frame();
      const after = stats();

      return { before, after };
    });

    const { before, after } = report;

    expect(errors).toEqual([]);
    expect(after.geometries).toBeLessThanOrEqual(before.geometries);
    expect(after.textures).toBeLessThanOrEqual(before.textures);

    // Programs are cached by three and shared across scenes; they should
    // plateau rather than grow with switches.
    expect(after.programs).toBeLessThanOrEqual(before.programs + 1);
  });

  test('unmounting releases everything a scene allocated', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });

    const report = await page.evaluate(async () => {
      const { mountDummy, stats, app } = window.__arcade;
      const frame = () => new Promise((r) => requestAnimationFrame(r));

      // Warm caches first.
      mountDummy(0);
      await frame();
      app.unmount();
      await frame();

      const empty = stats();
      mountDummy(1); // the disc scene: canvas texture + an unregistered mesh
      await frame();
      await frame();
      const loaded = stats();
      app.unmount();
      await frame();
      const unloaded = stats();

      return { empty, loaded, unloaded };
    });

    // The scene must actually have allocated something, or this proves nothing.
    expect(report.loaded.geometries).toBeGreaterThan(report.empty.geometries);
    expect(report.loaded.textures).toBeGreaterThan(report.empty.textures);

    // ...and giving it back must return to the baseline. The disc scene adds a
    // ring it deliberately does NOT register with the pool, so this also
    // exercises the teardown sweep backstop.
    expect(report.unloaded.geometries).toBe(report.empty.geometries);
    expect(report.unloaded.textures).toBe(report.empty.textures);
  });

  test('the loop paces to 60fps rather than the display refresh', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });

    const fps = await page.evaluate(async () => {
      const start = performance.now();
      const startFrame = window.__arcade.app.clock.frame;
      await new Promise((r) => setTimeout(r, 1200));
      const frames = window.__arcade.app.clock.frame - startFrame;
      return (frames / (performance.now() - start)) * 1000;
    });

    // The UPPER bound is the real assertion: the 60fps cap must hold, because
    // an uncapped 120Hz loop roughly doubles power draw and heats a tablet in
    // a child's lap, for motion deliberately too slow to benefit.
    //
    // The lower bound is weak on purpose. Headless WebKit throttles
    // requestAnimationFrame to roughly 16fps, so this cannot distinguish "our
    // cap is working" from "the environment is slow" — it only proves the loop
    // is advancing at all. Real frame rate is checked on the iPad via ?debug=1.
    expect(fps).toBeGreaterThan(5);
    expect(fps).toBeLessThan(70);
  });

  test("a mounted game's own camera gets the real viewport aspect", async ({ page }) => {
    // Regression: createLayout used to capture the camera by value, so
    // setCamera() swapped the render camera while layout kept updating the
    // original placeholder. Every game camera stayed at aspect 1, which on a
    // landscape iPad reads as a permanently zoomed-in view — and, because you
    // end up much closer to the geometry than intended, as washed-out colour
    // too, since you are looking at faces the key light never reaches.
    await page.goto('/');
    await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });

    const result = await page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const instance = window.__arcade.mountDummy(0);
      await frame();
      await frame();
      return {
        cameraAspect: instance.camera.aspect,
        viewportAspect: window.innerWidth / window.innerHeight,
      };
    });

    expect(result.viewportAspect).toBeGreaterThan(1); // landscape device profile
    expect(result.cameraAspect).toBeCloseTo(result.viewportAspect, 3);
  });

  test('a game that throws on create does not take the app down', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });

    const result = await page.evaluate(async () => {
      const { app, mountDummy } = window.__arcade;
      const frame = () => new Promise((r) => requestAnimationFrame(r));

      const before = app.clock.frame;
      const instance = app.mount({
        id: 'broken',
        create() {
          throw new Error('deliberate');
        },
      });
      await frame();
      await frame();

      // The loop must still be running, and a good scene must still mount.
      const advanced = app.clock.frame > before;
      mountDummy(0);
      await frame();

      return { instance, advanced, current: app.current };
    });

    expect(result.instance).toBeNull();
    expect(result.advanced).toBe(true);
    expect(result.current).toBe('dummy-blocks');
  });
});
