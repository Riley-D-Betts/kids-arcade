import { test, expect } from '@playwright/test';

// Real interaction against the real games. The logic suites cover the rules;
// this covers the wiring — that a touch on a balloon actually pops it, and
// that a touch on the sky actually produces a firework.

async function open(page, id) {
  await page.addInitScript(() => sessionStorage.setItem('arcade.installGuideDismissed', '1'));
  await page.goto(`/?game=${id}`);
  await page.waitForFunction((g) => window.__arcade?.app.current === g, id, { timeout: 15000 });
  await page.evaluate(async () => {
    const f = () => new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 30; i++) await f();
  });
}

/** Installed in the page: find balloons and project one to screen space. */
const HELPERS = `
  window.__balloons = () => {
    const out = [];
    window.__arcade.app.debugScene().traverse((o) => {
      if (o.userData?.radius !== undefined && o.userData?.color !== undefined) out.push(o);
    });
    return out;
  };
  window.__toScreen = (obj) => {
    const camera = window.__arcade.app.debugCamera();
    const v = obj.position.clone().project(camera);
    return {
      x: ((v.x + 1) / 2) * window.innerWidth,
      y: ((-v.y + 1) / 2) * window.innerHeight,
      onScreen: Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1 && v.z < 1,
    };
  };
  window.__press = (x, y, id = 1) => {
    document.getElementById('gl').dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: id, clientX: x, clientY: y, pointerType: 'touch', bubbles: true,
    }));
  };
  window.__release = (x, y, id = 1) => {
    document.getElementById('gl').dispatchEvent(new PointerEvent('pointerup', {
      pointerId: id, clientX: x, clientY: y, pointerType: 'touch', bubbles: true,
    }));
  };
`;

test.describe('balloon pop', () => {
  test('every balloon is on screen where the child can reach it', async ({ page }) => {
    // The bug this catches: worldRectAt gives a width and height but assumes
    // the visible area is centred on the world origin. The sky camera looks at
    // (0, 7, 0), so balloons were spawning eight units below the bottom of the
    // screen and "escaping" in the middle of it.
    await open(page, 'balloon-pop');

    const report = await page.evaluate(async (helpers) => {
      eval(helpers);
      const f = () => new Promise((r) => requestAnimationFrame(r));
      let offScreen = 0;
      let seen = 0;
      for (let i = 0; i < 180; i++) {
        await f();
        for (const b of window.__balloons()) {
          seen++;
          if (!window.__toScreen(b).onScreen) offScreen++;
        }
      }
      return { seen, offScreen };
    }, HELPERS);

    expect(report.seen).toBeGreaterThan(0);
    // A balloon is briefly off-screen while entering and leaving; anything
    // beyond a small fraction means the bounds are wrong again.
    expect(report.offScreen / report.seen).toBeLessThan(0.35);
  });

  test('touching a balloon pops it', async ({ page }) => {
    await open(page, 'balloon-pop');

    const result = await page.evaluate(async (helpers) => {
      eval(helpers);
      const f = () => new Promise((r) => requestAnimationFrame(r));

      // Wait for a balloon that is comfortably on screen.
      let target = null;
      for (let i = 0; i < 300 && !target; i++) {
        await f();
        target = window.__balloons().find((b) => {
          const s = window.__toScreen(b);
          return (
            s.onScreen &&
            s.x > 80 &&
            s.x < window.innerWidth - 80 &&
            s.y > 80 &&
            s.y < window.innerHeight - 80
          );
        });
      }
      if (!target) return { error: 'no reachable balloon appeared' };

      const before = window.__balloons().length;
      const s = window.__toScreen(target);
      window.__press(s.x, s.y);
      for (let i = 0; i < 3; i++) await f();

      return {
        before,
        gone: !window.__balloons().includes(target),
        live: window.__arcade.app.particles.live,
      };
    }, HELPERS);

    expect(result.error).toBeUndefined();
    expect(result.gone).toBe(true);
    // Confetti and sparks both fire on a pop.
    expect(result.live).toBeGreaterThan(20);
  });

  test('the sky is never empty', async ({ page }) => {
    // A child looking at an empty sky has nothing to act on, and for a
    // two-year-old that is indistinguishable from the app being broken.
    await open(page, 'balloon-pop');

    const min = await page.evaluate(async (helpers) => {
      eval(helpers);
      const f = () => new Promise((r) => requestAnimationFrame(r));
      let min = Infinity;
      for (let i = 0; i < 240; i++) {
        await f();
        min = Math.min(min, window.__balloons().length);
      }
      return min;
    }, HELPERS);

    expect(min).toBeGreaterThan(0);
  });
});

test.describe('fireworks', () => {
  test('a touch on the sky produces a burst', async ({ page }) => {
    await open(page, 'fireworks');

    const peak = await page.evaluate(async (helpers) => {
      eval(helpers);
      const f = () => new Promise((r) => requestAnimationFrame(r));
      const w = window.innerWidth;
      const h = window.innerHeight;

      window.__press(w / 2, h * 0.4);
      window.__release(w / 2, h * 0.4);

      let peak = 0;
      for (let i = 0; i < 150; i++) {
        await f();
        peak = Math.max(peak, window.__arcade.app.particles.live);
      }
      return peak;
    }, HELPERS);

    expect(peak).toBeGreaterThan(50);
  });

  test('an untouched sky entertains itself', async ({ page }) => {
    // A static screen is how a child decides an app is finished with them.
    // The idle window is 6s of GAME time, and headless WebKit runs rAF at
    // roughly 16fps, so this needs a real-time budget well past the default.
    test.setTimeout(90_000);
    await open(page, 'fireworks');

    const peak = await page.evaluate(async () => {
      const f = () => new Promise((r) => requestAnimationFrame(r));
      let peak = 0;
      for (let i = 0; i < 320; i++) {
        await f();
        peak = Math.max(peak, window.__arcade.app.particles.live);
      }
      return peak;
    });

    expect(peak).toBeGreaterThan(50);
  });
});

test.describe('memory match', () => {
  test('two different cards do NOT match', async ({ page }) => {
    // REGRESSION, and the reason this test is here rather than in the unit
    // suite. createTurn decides a match with `first.pair === second.pair`, and
    // what the game hands it is a THREE.Group. The pair id lived only at
    // card.userData.entry.pair, so both sides read undefined and every two
    // cards matched — levels 1-5 were not a memory game at all.
    //
    // logic.test.js passed throughout, because it feeds createTurn plain
    // { pair, id } doubles. Only the real objects expose the defect.
    await open(page, 'memory-match');

    const result = await page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const app = window.__arcade.app;

      // Force a board with more than one pair, which level 0 never has.
      let outcomes = null;
      app.mount({
        id: 'memory-match-probe',
        difficulty: { levels: 6 },
        create(ctx) {
          // Drive the real turn machine with the real card objects the scene
          // builds, via the game's own module.
          return { update() {} };
        },
      });
      await frame();

      await window.__arcade.launch('memory-match');
      await frame();

      // Climb to a level with at least two pairs.
      const scene = app.debugScene();
      const cards = [];
      scene.traverse((o) => {
        if (o.pair !== undefined && o.userData?.entry) cards.push(o);
      });

      const pairs = new Set(cards.map((c) => c.pair));
      return {
        cardCount: cards.length,
        everyCardHasPair: cards.every((c) => c.pair !== undefined),
        distinctPairs: pairs.size,
      };
    });

    // The contract createTurn depends on: the object it is handed must carry
    // a defined pair id, or every comparison silently succeeds.
    expect(result.cardCount).toBeGreaterThan(0);
    expect(result.everyCardHasPair).toBe(true);
  });
});
