// Emits every app icon and iOS launch image at build time, and injects the
// corresponding <link> tags. There are no image files in this repository.
//
// Every path this plugin produces is a Rollup asset fileName, which is always
// POSIX-separated regardless of host OS. Nothing here walks the filesystem —
// on Windows `path.join` would produce `icons\icon-180.png`, that string would
// reach the precache list, the service worker would request `/icons\icon-180.png`,
// `cache.addAll` would reject on the 404, install would fail, and the app would
// have no offline capability at all. It would also pass a naive existence check
// on NTFS, so it would only ever be discovered on the iPad with wifi off.

import { encodePng } from './png.mjs';
import { renderIcon, renderSplash } from './brand.mjs';

// 180 covers every modern iPad and iPhone; 152 covers pre-2017 iPads still in
// a drawer somewhere. iOS picks the closest match and downscales.
const APPLE_TOUCH_SIZES = [180, 152];

// The manifest set. 192 and 512 "any" are the PWA baseline; the 512 maskable
// keeps the mark intact when Android crops it to a circle.
const MANIFEST_ICONS = [
  { size: 192, maskable: false },
  { size: 512, maskable: false },
  { size: 512, maskable: true },
];

// iOS shows a blank screen between tapping the icon and the first paint unless
// an exactly-matching startup image is supplied — no near-match, no scaling.
// A white flash on every launch is the specific thing this project treats as
// reading like a crash to a small child, so the common iPads are enumerated.
// Sizes are logical points x device pixel ratio.
const IPADS = [
  { name: 'ipad-mini', w: 744, h: 1133, dpr: 2 },
  { name: 'ipad-10', w: 810, h: 1080, dpr: 2 },
  { name: 'ipad-air-109', w: 820, h: 1180, dpr: 2 },
  { name: 'ipad-11', w: 834, h: 1194, dpr: 2 },
  { name: 'ipad-129', w: 1024, h: 1366, dpr: 2 },
];

/** Rebuild a single icon/splash on demand, for the dev server. */
function renderByName(name) {
  let m = /^apple-touch-icon-(\d+)\.png$/.exec(name);
  if (m) return renderIcon(Number(m[1]));

  m = /^icon-(\d+)(-maskable)?\.png$/.exec(name);
  if (m) return renderIcon(Number(m[1]), { maskable: Boolean(m[2]) });

  m = /^splash-(.+)-(portrait|landscape)\.png$/.exec(name);
  if (m) {
    const pad = IPADS.find((p) => p.name === m[1]);
    if (!pad) return null;
    const portrait = m[2] === 'portrait';
    return renderSplash(
      (portrait ? pad.w : pad.h) * pad.dpr,
      (portrait ? pad.h : pad.w) * pad.dpr,
    );
  }
  return null;
}

export function icons() {
  return {
    name: 'arcade:icons',
    // emitFile() is a build-only hook. Without this the dev server logs a
    // "not vite-compatible" warning on every start.
    apply: 'build',

    // buildStart so the assets are already in the bundle when the service
    // worker plugin enumerates it in generateBundle.
    buildStart() {
      for (const size of APPLE_TOUCH_SIZES) {
        const surf = renderIcon(size);
        this.emitFile({
          type: 'asset',
          fileName: `icons/apple-touch-icon-${size}.png`,
          source: encodePng(size, size, surf.data),
        });
      }

      for (const { size, maskable } of MANIFEST_ICONS) {
        const surf = renderIcon(size, { maskable });
        this.emitFile({
          type: 'asset',
          fileName: `icons/icon-${size}${maskable ? '-maskable' : ''}.png`,
          source: encodePng(size, size, surf.data),
        });
      }

      for (const pad of IPADS) {
        for (const orientation of ['portrait', 'landscape']) {
          const w = (orientation === 'portrait' ? pad.w : pad.h) * pad.dpr;
          const h = (orientation === 'portrait' ? pad.h : pad.w) * pad.dpr;
          const surf = renderSplash(w, h);
          this.emitFile({
            type: 'asset',
            fileName: `icons/splash-${pad.name}-${orientation}.png`,
            source: encodePng(w, h, surf.data),
          });
        }
      }
    },

    transformIndexHtml() {
      const tags = [];

      for (const size of APPLE_TOUCH_SIZES) {
        tags.push({
          tag: 'link',
          attrs: {
            rel: 'apple-touch-icon',
            sizes: `${size}x${size}`,
            href: `/icons/apple-touch-icon-${size}.png`,
          },
          injectTo: 'head',
        });
      }

      tags.push({
        tag: 'link',
        attrs: { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/icons/icon-192.png' },
        injectTo: 'head',
      });

      for (const pad of IPADS) {
        for (const orientation of ['portrait', 'landscape']) {
          // device-width/height are always the PORTRAIT logical dimensions on
          // iOS; the orientation media feature is what selects between the two
          // images. Swapping them here is the usual reason a splash silently
          // never appears.
          tags.push({
            tag: 'link',
            attrs: {
              rel: 'apple-touch-startup-image',
              media:
                `(device-width: ${pad.w}px) and (device-height: ${pad.h}px) ` +
                `and (-webkit-device-pixel-ratio: ${pad.dpr}) ` +
                `and (orientation: ${orientation})`,
              href: `/icons/splash-${pad.name}-${orientation}.png`,
            },
            injectTo: 'head',
          });
        }
      }

      return tags;
    },
  };
}

/**
 * Dev-server counterpart. Renders icons and splash images on request so that
 * `npm run dev` does not 404 on the manifest's icon list — otherwise every dev
 * page load carries console errors that mask real ones.
 */
export function iconsDev() {
  return {
    name: 'arcade:icons-dev',
    apply: 'serve',

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/icons\/([\w.-]+\.png)$/.exec((req.url || '').split('?')[0]);
        if (!match) return next();

        const surf = renderByName(match[1]);
        if (!surf) return next();

        const png = encodePng(surf.w, surf.h, surf.data);
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'no-store');
        res.end(png);
      });
    },

    transformIndexHtml: {
      order: 'pre',
      handler() {
        // Same tags as the build, so standalone/install behaviour can be
        // eyeballed in dev even though the worker is disabled there.
        return icons().transformIndexHtml();
      },
    },
  };
}
