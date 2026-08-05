// The ONLY place colour literals exist in this project.
//
// tools/brand.mjs imports this file directly (Node reads ESM natively), so the
// generated app icons, the splash screens, the web manifest, the inline boot
// screen and the renderer clear colour cannot drift apart from each other.
//
// Values are tuned for NoToneMapping under the standard light rig in
// art/lighting.js, where peak irradiance lands near 1.05. If you raise the
// light intensities, saturated hues (notably `red`) clip their strongest
// channel and drift toward orange-white.

export const PALETTE = {
  // Environment
  sky: 0x8fd8ff,
  skyDeep: 0x3aa9e6,
  twilight: 0x2a2350,
  grass: 0x7bd44a,
  sand: 0xffd98a,

  // Toy colours — bright, saturated, unambiguous to a 2-year-old naming them
  red: 0xff4d4d,
  orange: 0xff8c1a,
  yellow: 0xffd400,
  lime: 0xa9e34b,
  green: 0x38d66b,
  teal: 0x18c6c6,
  blue: 0x3b8cff,
  indigo: 0x7a5bff,
  pink: 0xff5fa2,
  magenta: 0xe64980,
  purple: 0xb84dff,

  // Neutrals
  brown: 0xa9683f,
  cream: 0xfff3dc,
  ink: 0x2e3440,
  white: 0xffffff,
};

// The rotation used for anything that needs "a different bright colour than
// the last one" — balloons, confetti, cards, paint pots. Deliberately excludes
// lime and magenta, which read as near-duplicates of green and pink at the
// sizes and lighting we use.
export const TOY = [
  PALETTE.red,
  PALETTE.orange,
  PALETTE.yellow,
  PALETTE.green,
  PALETTE.teal,
  PALETTE.blue,
  PALETTE.indigo,
  PALETTE.pink,
  PALETTE.purple,
];

// The single brand colour. Manifest background_color and theme_color, the
// <meta name="theme-color">, the inline boot screen, the icon backdrop and the
// renderer clear colour are all this value.
//
// It is deliberately the colour the app OPENS on. A dark launch screen
// flashing to a bright app, dozens of times a week, in a dim room, reads to a
// small child as a crash-and-restart.
export const BRAND = PALETTE.sky;

/** `0x8fd8ff` -> `'#8fd8ff'`. Used by the manifest, the boot CSS and the docs. */
export function hex(n) {
  return '#' + n.toString(16).padStart(6, '0');
}
