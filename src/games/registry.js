// The game registry.
//
// Metadata and tile icons live HERE, in the entry chunk. The implementations
// are lazy `import()`s. That split is the whole point: the home screen needs an
// icon and an accent colour for all eight games at once, so if it reached into
// the game modules for them, Rollup would hoist all eight into the entry chunk
// and the code splitting would be a lie that nothing detects.
//
// verify-dist asserts eight distinct chunks exist and that no per-game MARKER
// string appears in the entry chunk.
//
// Why lazy at all, given everything is precached anyway? It is an
// update-reliability feature, not a load-time one. With a monolith, changing
// one balloon constant invalidates the whole ~250 kB bundle and the tablet has
// to re-download all of it on a connection it may not keep. It also makes "a
// game allocates nothing until it is entered" structural rather than a
// code-review convention.

import { PALETTE } from '../art/palette.js';
import { ICONS } from '../shell/icons.js';

export const GAMES = [
  {
    id: 'balloon-pop',
    accent: PALETTE.pink,
    icon: ICONS['balloon-pop'],
    load: () => import('./balloon-pop/index.js'),
  },
  {
    id: 'fireworks',
    accent: PALETTE.indigo,
    icon: ICONS.fireworks,
    load: () => import('./fireworks/index.js'),
  },
  {
    id: 'memory-match',
    accent: PALETTE.teal,
    icon: ICONS['memory-match'],
    load: () => import('./memory-match/index.js'),
  },
  {
    id: 'counting-zoo',
    accent: PALETTE.green,
    icon: ICONS['counting-zoo'],
    load: () => import('./counting-zoo/index.js'),
  },
  {
    id: 'fish-catch',
    accent: PALETTE.blue,
    icon: ICONS['fish-catch'],
    load: () => import('./fish-catch/index.js'),
  },
  {
    id: 'shape-sorter',
    accent: PALETTE.red,
    icon: ICONS['shape-sorter'],
    load: () => import('./shape-sorter/index.js'),
  },
  {
    id: 'silly-drive',
    accent: PALETTE.orange,
    icon: ICONS['silly-drive'],
    load: () => import('./silly-drive/index.js'),
  },
  {
    id: 'color-mixer',
    accent: PALETTE.purple,
    icon: ICONS['color-mixer'],
    load: () => import('./color-mixer/index.js'),
  },
];

export function gameById(id) {
  return GAMES.find((g) => g.id === id) ?? null;
}
