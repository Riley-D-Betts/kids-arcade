// Emits /app.webmanifest. Colours come from src/art/palette.js via brand.mjs,
// so they cannot drift from the boot screen or the renderer clear colour.

import { BRAND } from './brand.mjs';
import { hex } from '../src/art/palette.js';

function buildManifest() {
  return {
    // `id` pins the app identity across redeploys. Without it, changing
    // start_url makes the browser treat this as a different app and the
    // installed icon orphans on the home screen.
    id: '/',
    name: 'Arcade',
    short_name: 'Arcade',
    description: 'Games for small people.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // iOS ignores this and follows the device rotation lock, which is why
    // docs/ipad-setup.md walks through Guided Access -> Motion off. It is
    // still correct for Android and for the install prompt.
    orientation: 'landscape',
    background_color: hex(BRAND),
    theme_color: hex(BRAND),
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-512-maskable.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}

export function manifest() {
  return {
    name: 'arcade:manifest',
    apply: 'build',

    buildStart() {
      this.emitFile({
        type: 'asset',
        fileName: 'app.webmanifest',
        source: JSON.stringify(buildManifest(), null, 2),
      });
    },
  };
}

/** Dev-server counterpart, so `npm run dev` does not 404 on the manifest. */
export function manifestDev() {
  return {
    name: 'arcade:manifest-dev',
    apply: 'serve',

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if ((req.url || '').split('?')[0] !== '/app.webmanifest') return next();
        res.setHeader('Content-Type', 'application/manifest+json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(buildManifest(), null, 2));
      });
    },
  };
}
