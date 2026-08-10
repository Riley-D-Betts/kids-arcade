import { test, expect } from '@playwright/test';

// Runs in WebKit against the Docker container. Everything here is a check that
// cannot be made from Node: it needs a real browser engine and real nginx
// headers together.

test.describe('boot', () => {
  test('renders without console errors', async ({ page }) => {
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(() => !document.getElementById('boot'), null, { timeout: 10000 });

    expect(errors).toEqual([]);
  });

  test('makes no cross-origin requests', async ({ page }) => {
    // No ads, no analytics, no CDN, no fonts. If this ever fails, something
    // was added that would also break the app on a plane.
    // Collect every request, then filter AFTER navigating.
    //
    // Filtering inside the listener does not work: at the moment the first
    // requests fire, page.url() is still about:blank, so every one of them
    // looks cross-origin. Comparing against the settled origin also means this
    // cannot rot when the published port changes.
    const requested = [];
    page.on('request', (r) => requested.push(r.url()));

    await page.goto('/');
    await page.waitForTimeout(2500);

    const origin = new URL(page.url()).origin;
    const foreign = requested.filter((u) => {
      const url = new URL(u);
      return url.origin !== origin && url.protocol !== 'data:';
    });

    expect(foreign).toEqual([]);
  });

  test('serves the headers the PWA depends on', async ({ page }) => {
    const html = await page.goto('/');
    expect(html.headers()['cache-control']).toBe('no-cache, must-revalidate');

    const sw = await page.request.get('/sw.js');
    expect(sw.headers()['cache-control']).toBe('no-cache, must-revalidate');
    expect(sw.headers()['service-worker-allowed']).toBe('/');
    // Safari refuses to execute a module script served as octet-stream. This
    // is the check that catches an nginx MIME map wiped by a `types {}` block.
    expect(sw.headers()['content-type']).toMatch(/javascript/);

    const manifest = await page.request.get('/app.webmanifest');
    expect(manifest.headers()['content-type']).toContain('application/manifest+json');

    const info = await (await page.request.get('/build-info.json')).json();
    const asset = info.precache.find((p) => p.endsWith('.js'));
    const js = await page.request.get(asset);
    expect(js.headers()['content-type']).toMatch(/javascript/);
    expect(js.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  test('has the iOS install metadata', async ({ page }) => {
    await page.goto('/');
    // viewport-fit=cover is what makes env(safe-area-inset-*) report real
    // values in standalone mode; without it the canvas letterboxes.
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /viewport-fit=cover/,
    );
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
      'content',
      'yes',
    );
    expect(await page.locator('link[rel="apple-touch-icon"]').count()).toBeGreaterThan(0);
    expect(await page.locator('link[rel="apple-touch-startup-image"]').count()).toBeGreaterThan(0);
  });

  test('suppresses the iOS gestures that let a child escape', async ({ page }) => {
    await page.goto('/');
    const style = await page.evaluate(() => {
      const b = getComputedStyle(document.body);
      return {
        touchAction: b.touchAction,
        position: b.position,
        overflow: b.overflow,
        userSelect: b.webkitUserSelect || b.userSelect,
        scrollable: document.documentElement.scrollHeight > window.innerHeight,
        // WebKit reports false for CSS.supports('overscroll-behavior', ...) —
        // it is not implemented. That is precisely why the rubber-band fix in
        // styles.css does not rely on it: position:fixed + overflow:hidden is
        // what actually stops overscroll on Safari. Recorded rather than
        // asserted, so this test tells us if Safari ever gains support.
        overscrollSupported: CSS.supports('overscroll-behavior', 'none'),
      };
    });

    expect(style.touchAction).toBe('none'); // kills pinch and double-tap zoom
    expect(style.position).toBe('fixed'); // the real rubber-band fix
    expect(style.overflow).toBe('hidden');
    expect(style.userSelect).toBe('none');
    expect(style.scrollable).toBe(false);
  });

  test('installs a worker that caches the whole app', async ({ page }) => {
    await page.goto('/');

    const result = await page.waitForFunction(
      async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg?.active) return false;
        const keys = await caches.keys();
        if (!keys.length) return false;
        const cache = await caches.open(keys[0]);
        const entries = await cache.keys();
        const expected = await fetch('/build-info.json').then((r) => r.json());
        if (entries.length < expected.precache.length) return false;
        return { cached: entries.length, expected: expected.precache.length };
      },
      null,
      { timeout: 25000 },
    );

    const { cached, expected } = await result.jsonValue();
    expect(cached).toBe(expected);
  });

  // What this does NOT do: cut the network and reload. Playwright's WebKit
  // throws an internal error navigating while offline, and its route
  // interception preempts the service worker for main-frame navigations, so
  // both available techniques test the wrong path. The real airplane-mode test
  // is step 3 of docs/ipad-setup.md and has to happen on the tablet.
  //
  // What this DOES do is assert the thing that determines whether that test
  // passes: every precache entry resolves out of Cache Storage to a real
  // response, and the navigation fallback returns the actual app shell rather
  // than an error page or a truncated body. That catches the failure modes
  // that genuinely occur — a missing entry, a backslashed path, a 404 cached
  // as if it were an asset.
  test('every precached URL resolves from cache to a real response', async ({ page }) => {
    await page.goto('/');
    // Wait for the worker to finish precaching before pulling the plug.
    await page.waitForFunction(
      async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg?.active) return false;
        const keys = await caches.keys();
        if (!keys.length) return false;
        const expected = await fetch('/build-info.json').then((r) => r.json());
        const cache = await caches.open(keys[0]);
        return (await cache.keys()).length >= expected.precache.length;
      },
      null,
      { timeout: 25000 },
    );

    const report = await page.evaluate(async () => {
      const info = await fetch('/build-info.json').then((r) => r.json());
      const keys = await caches.keys();
      const cache = await caches.open(keys[0]);

      const missing = [];
      const empty = [];
      for (const url of info.precache) {
        const hit = await cache.match(url);
        if (!hit) {
          missing.push(url);
          continue;
        }
        const body = await hit.clone().arrayBuffer();
        if (!hit.ok || body.byteLength === 0) empty.push(`${url} (${hit.status}, ${body.byteLength}b)`);
      }

      // The navigation fallback must be the real shell.
      const shell = await cache.match('/index.html');
      const html = shell ? await shell.text() : '';

      return {
        total: info.precache.length,
        missing,
        empty,
        shellHasCanvas: html.includes('id="gl"'),
        shellHasModuleScript: /<script[^>]*type="module"/.test(html),
        shellHasManifest: html.includes('rel="manifest"'),
      };
    });

    expect(report.missing).toEqual([]);
    expect(report.empty).toEqual([]);
    expect(report.total).toBeGreaterThan(15);
    expect(report.shellHasCanvas).toBe(true);
    expect(report.shellHasModuleScript).toBe(true);
    expect(report.shellHasManifest).toBe(true);
  });
});
