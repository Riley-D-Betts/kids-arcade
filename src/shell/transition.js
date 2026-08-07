// The wipe between the home screen and a game.
//
// Its real job is covering the moment a lazy chunk is fetched and a scene is
// built, which on a cold cache can be a couple of hundred milliseconds. Without
// it the child taps a tile and the screen freezes on the old view — which reads
// as "it's broken", and small children respond to that by tapping harder.
//
// Brand-coloured, never black. A dark flash between screens reads as a crash.

import { hex, BRAND } from '../art/palette.js';

const DURATION_MS = 220;

export function createTransition() {
  const el = document.getElementById('wipe');
  el.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:40',
    `background:${hex(BRAND)}`,
    'opacity:0',
    'pointer-events:none',
    `transition:opacity ${DURATION_MS}ms ease-in-out`,
  ].join(';');

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    /**
     * Cover the screen, run `work`, then uncover. `work` may be async — the
     * cover stays up for as long as it takes.
     */
    async cover(work) {
      el.style.pointerEvents = 'auto'; // swallow taps mid-swap
      el.style.opacity = '1';
      await wait(DURATION_MS);
      try {
        await work?.();
      } finally {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
      }
    },
  };
}

export { DURATION_MS };
