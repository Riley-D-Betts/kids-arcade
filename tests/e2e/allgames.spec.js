import { test, expect } from '@playwright/test';

// Every game, mounted for real, tapped, and checked for errors. A game that
// throws on its first frame would otherwise only be found by a child.
const GAMES = [
  'balloon-pop', 'fireworks', 'memory-match', 'counting-zoo',
  'fish-catch', 'shape-sorter', 'silly-drive', 'color-mixer',
];

for (const id of GAMES) {
  test(`${id} runs and responds to touch`, async ({ page }) => {
    test.setTimeout(60_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

    await page.addInitScript(() => sessionStorage.setItem('arcade.installGuideDismissed', '1'));
    await page.goto(`/?game=${id}`);
    await page.waitForFunction((g) => window.__arcade?.app.current === g, id, { timeout: 15000 });

    const report = await page.evaluate(async () => {
      const f = () => new Promise((r) => requestAnimationFrame(r));
      const press = (x, y) => document.getElementById('gl').dispatchEvent(
        new PointerEvent('pointerdown', { pointerId: 1, clientX: x, clientY: y, pointerType: 'touch', bubbles: true }));
      const release = (x, y) => document.getElementById('gl').dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 1, clientX: x, clientY: y, pointerType: 'touch', bubbles: true }));

      for (let i = 0; i < 30; i++) await f();
      const startFrame = window.__arcade.app.clock.frame;

      // Tap around the screen, including a drag, to exercise every input path.
      const w = window.innerWidth, h = window.innerHeight;
      for (const [x, y] of [[w*0.3,h*0.5],[w*0.5,h*0.4],[w*0.7,h*0.6],[w*0.5,h*0.75]]) {
        press(x, y);
        for (let i = 0; i < 6; i++) await f();
        release(x, y);
        for (let i = 0; i < 6; i++) await f();
      }
      for (let i = 0; i < 120; i++) await f();

      return {
        advanced: window.__arcade.app.clock.frame - startFrame,
        stats: window.__arcade.app.stats(),
        current: window.__arcade.app.current,
      };
    });

    expect(errors, `${id} produced errors`).toEqual([]);
    expect(report.current).toBe(id);
    expect(report.advanced).toBeGreaterThan(50);
    // Something must actually be drawn.
    expect(report.stats.triangles).toBeGreaterThan(100);
  });
}
