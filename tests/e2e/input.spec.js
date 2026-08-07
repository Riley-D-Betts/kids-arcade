import { test, expect } from '@playwright/test';

// Exercises the real DOM path: PointerEvents on the canvas, through input.js,
// into a game scope. pointer-core.test.js covers the rules exhaustively; this
// confirms the wiring, the chrome exclusion and the shell behaviour that only
// exist in a browser.

/** Install a probe game that records everything its input scope receives. */
async function mountProbe(page) {
  await page.evaluate(() => {
    window.__events = [];
    window.__arcade.app.mount({
      id: 'input-probe',
      create(ctx) {
        const record = (type) => (e) => window.__events.push({ type, id: e.id, x: e.x, y: e.y });
        ctx.input
          .onPress(record('press'))
          .onTap(record('tap'))
          .onDragStart(record('dragstart'))
          .onDrag(record('drag'))
          .onDragEnd(record('dragend'));
        return { update() {} };
      },
    });
  });
}

/** Dispatch a PointerEvent on the canvas exactly as a real touch would. */
async function pointer(page, type, id, x, y) {
  await page.evaluate(
    ({ type, id, x, y }) => {
      const canvas = document.getElementById('gl');
      canvas.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          clientX: x,
          clientY: y,
          pointerType: 'touch',
          isPrimary: id === 1,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { type, id, x, y },
  );
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('arcade.installGuideDismissed', '1'));
  await page.goto('/');
  await page.waitForFunction(() => window.__arcade, null, { timeout: 10000 });
});

test('a real tap actually reaches the canvas', async ({ page }) => {
  // REGRESSION, and the reason this test uses page.touchscreen rather than a
  // dispatched event. The parent menu's overlay carried an inline
  // `display:grid`, which beats the UA stylesheet's `[hidden]{display:none}`,
  // so `hidden = true` did nothing and a full-screen transparent overlay sat
  // on top of the canvas swallowing every touch. The arcade was completely
  // unresponsive on the tablet while looking perfectly fine.
  //
  // Every other test in this file dispatches events straight onto the canvas,
  // which bypasses hit-testing and cannot see this class of bug at all.
  await page.waitForTimeout(700); // let the boot screen clear

  const topElement = await page.evaluate(() => {
    const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return el ? el.id || el.tagName : 'none';
  });
  expect(topElement).toBe('gl');

  await mountProbe(page);
  await page.touchscreen.tap(400, 500);

  const presses = await page.evaluate(() => window.__events.filter((e) => e.type === 'press'));
  expect(presses).toHaveLength(1);
});

test('nothing invisible covers the canvas at any corner', async ({ page }) => {
  await page.waitForTimeout(700);
  const covering = await page.evaluate(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Sample well inside the edges, avoiding the home button's top-right corner.
    const points = [
      [w * 0.5, h * 0.5],
      [w * 0.15, h * 0.2],
      [w * 0.15, h * 0.85],
      [w * 0.85, h * 0.85],
    ];
    return points
      .map(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el ? el.id || el.tagName : 'none';
      })
      .filter((id) => id !== 'gl');
  });
  expect(covering).toEqual([]);
});

test('four simultaneous fingers each produce a press', async ({ page }) => {
  // A toddler puts a whole hand on the glass. Every contact must register —
  // this is the single behaviour the whole multi-touch design exists for.
  await mountProbe(page);

  for (let i = 1; i <= 4; i++) await pointer(page, 'pointerdown', i, 200 + i * 60, 400);

  const presses = await page.evaluate(() => window.__events.filter((e) => e.type === 'press'));
  expect(presses).toHaveLength(4);
  expect(presses.map((e) => e.id)).toEqual([1, 2, 3, 4]);
});

test('each finger taps independently', async ({ page }) => {
  await mountProbe(page);
  for (let i = 1; i <= 3; i++) await pointer(page, 'pointerdown', i, 200 + i * 60, 400);
  for (let i = 1; i <= 3; i++) await pointer(page, 'pointerup', i, 200 + i * 60, 400);

  const taps = await page.evaluate(() => window.__events.filter((e) => e.type === 'tap'));
  expect(taps).toHaveLength(3);
});

test('a drag reports start, moves and end', async ({ page }) => {
  await mountProbe(page);
  await pointer(page, 'pointerdown', 1, 300, 400);
  await pointer(page, 'pointermove', 1, 340, 400);
  await pointer(page, 'pointermove', 1, 400, 400);
  await pointer(page, 'pointerup', 1, 400, 400);

  const types = await page.evaluate(() => window.__events.map((e) => e.type));
  expect(types).toContain('dragstart');
  expect(types).toContain('drag');
  expect(types).toContain('dragend');
  expect(types).not.toContain('tap');
});

test('the newest finger steals the drag from an earlier one', async ({ page }) => {
  await mountProbe(page);
  await pointer(page, 'pointerdown', 1, 300, 400);
  await pointer(page, 'pointermove', 1, 360, 400);
  await pointer(page, 'pointerdown', 2, 700, 500);
  await pointer(page, 'pointermove', 2, 780, 500);

  const result = await page.evaluate(() => ({
    owner: window.__arcade.app.input.core.dragOwner,
    stolen: window.__events.filter((e) => e.type === 'dragend').length,
  }));
  expect(result.owner).toBe(2);
  expect(result.stolen).toBe(1);
});

test('touches on the home button never reach the game', async ({ page }) => {
  // Otherwise a child dragging off the home button would start a drag in the
  // game underneath it.
  await mountProbe(page);

  const rect = await page.evaluate(() => window.__arcade.app.layout.chromeRect);
  await pointer(page, 'pointerdown', 1, rect.x + rect.w / 2, rect.y + rect.h / 2);
  await pointer(page, 'pointerup', 1, rect.x + rect.w / 2, rect.y + rect.h / 2);

  const events = await page.evaluate(() => window.__events);
  expect(events).toHaveLength(0);
});

test('the home button ignores a palm brushing across it', async ({ page }) => {
  // It commits only when BOTH the press and the release land on the button.
  // A press elsewhere that happens to lift over it must not yank a child out
  // of a game mid-play.
  await page.evaluate(() => {
    window.__arcade.mountDummy(0);
    window.__homeFired = 0;
    const btn = window.__arcade.home.element;
    btn.addEventListener('click', () => window.__homeFired++);
  });

  const before = await page.evaluate(() => window.__arcade.app.current);
  expect(before).toBe('dummy-blocks');

  await page.evaluate(() => {
    const btn = window.__arcade.home.element;
    // Release over the button without ever pressing it.
    btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, bubbles: true }));
  });

  expect(await page.evaluate(() => window.__arcade.app.current)).toBe('dummy-blocks');
});

test('the home button works when pressed and released on it', async ({ page }) => {
  await page.evaluate(() => window.__arcade.mountDummy(0));
  expect(await page.evaluate(() => window.__arcade.app.current)).toBe('dummy-blocks');

  await page.evaluate(() => {
    const btn = window.__arcade.home.element;
    btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 9, bubbles: true }));
    btn.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, bubbles: true }));
  });

  // goHome now mounts the home screen rather than leaving nothing mounted —
  // a child must always have something on screen they can touch.
  await expect
    .poll(() => page.evaluate(() => window.__arcade.app.current), { timeout: 8000 })
    .toBe('home');
});

test('three held fingers open the parent menu', async ({ page }) => {
  await mountProbe(page);
  for (let i = 1; i <= 3; i++) await pointer(page, 'pointerdown', i, 300 + i * 80, 500);

  await expect
    .poll(() => page.evaluate(() => window.__arcade.parentMenu.isOpen), { timeout: 5000 })
    .toBe(true);

  // The panel shows the deployed build id, which is the whole point of it
  // existing at 2am when a tablet is stuck on an old version.
  const text = await page.evaluate(() => document.getElementById('parentMenu').textContent);
  expect(text).toMatch(/build [0-9a-f]{12}/);
});

test('a toddler hand of four fingers does not open the parent menu', async ({ page }) => {
  await mountProbe(page);
  for (let i = 1; i <= 4; i++) await pointer(page, 'pointerdown', i, 300 + i * 80, 500);
  await page.waitForTimeout(2200);
  expect(await page.evaluate(() => window.__arcade.parentMenu.isOpen)).toBe(false);
});

test('three fingers sweeping across a game does not open the parent menu', async ({ page }) => {
  await mountProbe(page);
  for (let i = 1; i <= 3; i++) await pointer(page, 'pointerdown', i, 200 + i * 80, 500);
  for (let step = 1; step <= 12; step++) {
    for (let i = 1; i <= 3; i++) {
      await pointer(page, 'pointermove', i, 200 + i * 80 + step * 25, 500);
    }
  }
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__arcade.parentMenu.isOpen)).toBe(false);
});
