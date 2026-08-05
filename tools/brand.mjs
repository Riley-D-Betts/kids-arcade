// A tiny software rasteriser, used at build time to draw the app icons and the
// iOS splash screens.
//
// This file imports src/art/palette.js directly (Node reads ESM natively), so
// the icon on the home screen, the manifest's background_color, the boot screen
// and the renderer's clear colour are all provably the same colour. That is the
// entire reason this exists rather than a checked-in PNG.
//
// Anti-aliasing is analytic (per-pixel coverage from a signed distance), not
// supersampled. A 4x supersampled 1024px icon would allocate a 67 MB buffer for
// a handful of circles.

import { PALETTE, BRAND } from '../src/art/palette.js';

function createSurface(w, h) {
  return { w, h, data: new Uint8ClampedArray(w * h * 4) };
}

/** Fill the whole surface with an opaque colour. */
function fill(surf, color) {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const { data } = surf;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
}

/** Source-over composite of a single pixel at the given coverage. */
function blend(surf, x, y, color, coverage) {
  if (coverage <= 0) return;
  const a = Math.min(coverage, 1);
  const i = (y * surf.w + x) * 4;
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  const { data } = surf;
  data[i] = data[i] * (1 - a) + r * a;
  data[i + 1] = data[i + 1] * (1 - a) + g * a;
  data[i + 2] = data[i + 2] * (1 - a) + b * a;
  data[i + 3] = Math.max(data[i + 3], a * 255);
}

/**
 * Anti-aliased filled circle. Coverage is derived from the distance to the
 * edge, which is exact enough at any size we emit and costs one sqrt per pixel
 * in the bounding box.
 */
function circle(surf, cx, cy, radius, color, alpha = 1) {
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const x1 = Math.min(surf.w - 1, Math.ceil(cx + radius + 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const y1 = Math.min(surf.h - 1, Math.ceil(cy + radius + 1));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      // Coverage ramps across one pixel at the boundary.
      const coverage = Math.min(Math.max(radius + 0.5 - dist, 0), 1);
      blend(surf, x, y, color, coverage * alpha);
    }
  }
}

/**
 * The mark: three toy balls in a loose triangle.
 *
 * Deliberately not a logotype — the child cannot read, and this has to survive
 * being drawn at 60 CSS px on a home screen next to Netflix. Three saturated
 * circles at that size read as "the toy one". Red, yellow and purple are
 * chosen because all three separate cleanly from the sky-blue field; a blue
 * ball would disappear into it.
 *
 * `scale` is the fraction of the canvas the mark may occupy. Maskable icons
 * pass a smaller value so the mark survives being cropped to a circle.
 */
function drawMark(surf, scale) {
  const s = surf.w;
  const cx = s / 2;
  const cy = s / 2;
  const r = s * scale * 0.21;
  const spread = s * scale * 0.23;

  const balls = [
    { x: cx - spread, y: cy - spread * 0.55, color: PALETTE.red },
    { x: cx + spread, y: cy - spread * 0.55, color: PALETTE.yellow },
    { x: cx, y: cy + spread * 0.85, color: PALETTE.purple },
  ];

  // Contact shadows first, so the balls sit on the field rather than float.
  for (const b of balls) {
    circle(surf, b.x, b.y + r * 0.16, r, PALETTE.ink, 0.14);
  }
  for (const b of balls) {
    circle(surf, b.x, b.y, r, b.color);
    // A highlight sells them as spheres rather than flat discs.
    circle(surf, b.x - r * 0.3, b.y - r * 0.34, r * 0.26, PALETTE.white, 0.55);
  }
}

/**
 * A square app icon, fully opaque and full-bleed.
 *
 * Opaque and full-bleed is not a style choice. iOS applies its own corner mask
 * to apple-touch-icon and composites any transparency against black, so a
 * rounded-with-transparent-corners source produces black corners on the home
 * screen.
 *
 * @param {number} size
 * @param {{maskable?: boolean}} [opts]
 */
export function renderIcon(size, { maskable = false } = {}) {
  const surf = createSurface(size, size);
  fill(surf, BRAND);
  // Maskable icons may be cropped to a circle inscribed in the middle 80%.
  drawMark(surf, maskable ? 0.62 : 0.86);
  return surf;
}

/**
 * An iOS launch image. Same field colour as the boot screen so the handoff
 * from splash to app is invisible.
 */
export function renderSplash(width, height) {
  const surf = createSurface(width, height);
  fill(surf, BRAND);

  // The mark is sized against the short edge and centred, so one routine
  // serves both orientations.
  const short = Math.min(width, height);
  const mark = createSurface(short, short);
  fill(mark, BRAND);
  drawMark(mark, 0.42);

  const ox = Math.floor((width - short) / 2);
  const oy = Math.floor((height - short) / 2);
  for (let y = 0; y < short; y++) {
    const dstRow = (y + oy) * width + ox;
    const srcRow = y * short;
    surf.data.set(mark.data.subarray(srcRow * 4, (srcRow + short) * 4), dstRow * 4);
  }
  return surf;
}

export { BRAND };
