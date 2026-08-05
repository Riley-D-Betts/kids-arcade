import { describe, it, expect } from 'vitest';
import { encodePng, readPngHeader } from './png.mjs';
import { renderIcon, renderSplash } from './brand.mjs';
import { BRAND } from '../src/art/palette.js';

describe('encodePng', () => {
  it('round-trips dimensions through the header', () => {
    const rgba = new Uint8ClampedArray(7 * 3 * 4);
    const header = readPngHeader(encodePng(7, 3, rgba));
    expect(header).toEqual({ width: 7, height: 3, bitDepth: 8, colorType: 6 });
  });

  it('emits a valid PNG signature', () => {
    const png = encodePng(1, 1, new Uint8ClampedArray(4));
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  it('ends with an IEND chunk', () => {
    const png = encodePng(2, 2, new Uint8ClampedArray(16));
    expect(png.subarray(png.length - 8, png.length - 4).toString('ascii')).toBe('IEND');
  });

  it('rejects a buffer that does not match the dimensions', () => {
    // This is the guard that stops a silently truncated icon reaching the
    // manifest, which iOS renders as a blank square.
    expect(() => encodePng(4, 4, new Uint8ClampedArray(10))).toThrow(/expected 64 bytes/);
  });

  it('rejects nonsense dimensions', () => {
    expect(() => encodePng(0, 4, new Uint8ClampedArray(0))).toThrow(/bad width/);
    expect(() => encodePng(4, -1, new Uint8ClampedArray(0))).toThrow(/bad height/);
  });

  it('readPngHeader rejects non-PNG input', () => {
    expect(() => readPngHeader(Buffer.alloc(64))).toThrow(/not a PNG/);
  });
});

describe('brand artwork', () => {
  it('renders icons at the requested size', () => {
    for (const size of [180, 192, 512]) {
      const surf = renderIcon(size);
      expect(surf.w).toBe(size);
      expect(surf.data.length).toBe(size * size * 4);
      expect(readPngHeader(encodePng(size, size, surf.data))).toMatchObject({
        width: size,
        height: size,
      });
    }
  });

  it('icons are fully opaque everywhere', () => {
    // iOS composites any transparency in an apple-touch-icon against black,
    // so a single non-opaque pixel shows up as a black notch on the home
    // screen. Check every alpha byte, not a sample.
    const { data } = renderIcon(180);
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBe(255);
    }
  });

  it('icon corners are the brand colour', () => {
    // Full-bleed, not rounded — iOS supplies its own corner mask.
    const size = 128;
    const { data } = renderIcon(size);
    const r = (BRAND >> 16) & 0xff;
    const g = (BRAND >> 8) & 0xff;
    const b = BRAND & 0xff;
    const corners = [0, (size - 1) * 4, (size - 1) * size * 4, (size * size - 1) * 4];
    for (const i of corners) {
      expect([data[i], data[i + 1], data[i + 2]]).toEqual([r, g, b]);
    }
  });

  it('the maskable icon keeps its mark inside the safe circle', () => {
    // A maskable icon may be cropped to a circle inscribed in the middle 80%.
    // Anything outside that radius must still be plain background.
    const size = 256;
    const { data } = renderIcon(size, { maskable: true });
    const r = (BRAND >> 16) & 0xff;
    const safeRadius = size * 0.4;
    const c = size / 2;
    let outsideMarked = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
        if (d <= safeRadius) continue;
        if (data[(y * size + x) * 4] !== r) outsideMarked++;
      }
    }
    expect(outsideMarked).toBe(0);
  });

  it('renders splash images in both orientations', () => {
    for (const [w, h] of [
      [1620, 2160],
      [2160, 1620],
    ]) {
      const surf = renderSplash(w, h);
      expect(surf.data.length).toBe(w * h * 4);
      expect(readPngHeader(encodePng(w, h, surf.data))).toMatchObject({
        width: w,
        height: h,
      });
    }
  });

  it('splash images are fully opaque', () => {
    const { data } = renderSplash(320, 240);
    for (let i = 3; i < data.length; i += 4) {
      expect(data[i]).toBe(255);
    }
  });
});
