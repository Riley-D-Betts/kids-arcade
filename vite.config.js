import { defineConfig } from 'vitest/config';
import { icons, iconsDev } from './tools/vite-plugin-icons.mjs';
import { manifest, manifestDev } from './tools/vite-plugin-manifest.mjs';
import { serviceWorker } from './tools/vite-plugin-sw.mjs';

export default defineConfig({
  // The *Dev variants are apply:'serve' and render the same artwork on demand;
  // the others are apply:'build'. serviceWorker is enforce:'post' so it
  // enumerates a bundle that already contains the icons, splash and manifest.
  plugins: [icons(), iconsDev(), manifest(), manifestDev(), serviceWorker()],

  // Hosted at the root of its own hostname. Subpaths are not supported —
  // the service worker scope and the manifest start_url both assume '/'.
  base: '/',

  build: {
    // iPadOS 15.4 is the floor: it is the first version with dialog/:has and
    // structuredClone, and the oldest iPad still receiving Safari updates.
    target: 'safari15.4',
    sourcemap: false,
    assetsDir: 'assets',
    // Every byte is precached, so a large inline budget only makes the entry
    // chunk churn on unrelated edits. Keep assets as separate hashed files.
    assetsInlineLimit: 0,
    // three's core is ~520 kB raw / ~130 kB gzipped and lives in the entry
    // chunk by design — every game needs it. The eight games split into their
    // own lazy chunks (Phase 6); this limit is set above the floor three sets
    // so the warning stays meaningful instead of always firing.
    chunkSizeWarningLimit: 700,
  },

  server: {
    host: true,
    port: 5173,
  },

  test: {
    include: ['src/**/*.test.js', 'tools/**/*.test.js'],
    environment: 'node',
  },
});
