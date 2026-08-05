import { describe, it, expect } from 'vitest';
import { PRECACHE_ENTRY } from './vite-plugin-sw.mjs';

// The precache list is the single point where a host-OS path can turn into a
// URL. Getting it wrong costs the app its entire offline capability, and the
// failure is invisible on Windows: `fs.existsSync('dist/assets\\main.js')`
// returns true on NTFS, so a filesystem-based check passes on the dev machine
// and only the iPad, offline, ever finds out.

describe('PRECACHE_ENTRY', () => {
  it('accepts the shapes Rollup actually emits', () => {
    const good = [
      '/',
      '/index.html',
      '/sw.js',
      '/app.webmanifest',
      '/assets/index-BHHMqhNU.js',
      '/assets/index-n79kjxkt.css',
      '/icons/apple-touch-icon-180.png',
      '/icons/icon-512-maskable.png',
      '/icons/splash-ipad-129-landscape.png',
    ];
    for (const url of good) {
      expect(PRECACHE_ENTRY.test(url), `${url} should be accepted`).toBe(true);
    }
  });

  it('rejects Windows path separators', () => {
    // This is the actual bug this regex exists to catch.
    const bad = [
      '/assets\\index-abc123.js',
      '\\index.html',
      '/icons\\icon-192.png',
      'C:/Code/Arcade/dist/index.html',
    ];
    for (const url of bad) {
      expect(PRECACHE_ENTRY.test(url), `${url} should be rejected`).toBe(false);
    }
  });

  it('rejects anything that is not root-relative', () => {
    const bad = [
      'index.html',
      'assets/index.js',
      'https://example.com/index.js',
      '//cdn.example.com/three.js',
      './index.html',
    ];
    for (const url of bad) {
      expect(PRECACHE_ENTRY.test(url), `${url} should be rejected`).toBe(false);
    }
  });

  it('rejects query strings and fragments', () => {
    // cache.match() compares full URLs by default, so a precache entry with a
    // query would never match the request the app actually makes.
    expect(PRECACHE_ENTRY.test('/index.html?v=2')).toBe(false);
    expect(PRECACHE_ENTRY.test('/index.html#top')).toBe(false);
  });

  it('rejects spaces and encoded characters', () => {
    expect(PRECACHE_ENTRY.test('/my file.js')).toBe(false);
    expect(PRECACHE_ENTRY.test('/my%20file.js')).toBe(false);
  });
});
