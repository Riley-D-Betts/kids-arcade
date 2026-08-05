import { describe, it, expect } from 'vitest';
import { PALETTE, TOY, BRAND, hex } from './palette.js';

describe('palette', () => {
  it('every colour is a valid 24-bit RGB integer', () => {
    for (const [name, value] of Object.entries(PALETTE)) {
      expect(Number.isInteger(value), `${name} is not an integer`).toBe(true);
      expect(value, `${name} is out of range`).toBeGreaterThanOrEqual(0);
      expect(value, `${name} is out of range`).toBeLessThanOrEqual(0xffffff);
    }
  });

  it('hex() round-trips to a 7-character CSS colour', () => {
    expect(hex(0x8fd8ff)).toBe('#8fd8ff');
    // Leading-zero colours must not collapse to a short string — the manifest
    // and the boot CSS both parse this literally.
    expect(hex(0x000f0a)).toBe('#000f0a');
    expect(hex(PALETTE.ink)).toHaveLength(7);
  });

  it('BRAND matches the hard-coded literals that cannot import it', () => {
    // index.html's inline boot style and its theme-color meta tag are parsed
    // before any module runs, so they carry a literal. tools/brand.mjs imports
    // this file, but the HTML cannot — this test is the only thing keeping the
    // first painted pixel the same colour as the app it opens into.
    expect(hex(BRAND)).toBe('#8fd8ff');
  });

  it('TOY colours are all distinct', () => {
    expect(new Set(TOY).size).toBe(TOY.length);
  });

  it('TOY colours are all drawn from PALETTE', () => {
    const known = new Set(Object.values(PALETTE));
    for (const c of TOY) expect(known.has(c)).toBe(true);
  });

  it('TOY excludes the two hues that read as duplicates', () => {
    // lime reads as green and magenta reads as pink at the sizes and lighting
    // this arcade uses. A child naming colours aloud should never be handed a
    // pair they cannot tell apart.
    expect(TOY).not.toContain(PALETTE.lime);
    expect(TOY).not.toContain(PALETTE.magenta);
  });
});
