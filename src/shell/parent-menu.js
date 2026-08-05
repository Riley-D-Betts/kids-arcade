// The parent-only panel, opened by holding three fingers anywhere.
//
// Text is allowed here: this surface is unreachable by the gesture vocabulary
// of a small child, and the parent needs to be able to read a build id at 2am
// when a tablet is stuck on an old version.

import { hex, PALETTE } from '../art/palette.js';
import { nuke } from '../pwa/nuke.js';
import { getBuildId, updateReady, applyUpdate } from '../pwa/register.js';

const PREFS_KEY = 'arcade.prefs';

export function loadPrefs() {
  try {
    return { muted: false, quality: 'auto', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { muted: false, quality: 'auto' };
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing or a full quota. Preferences are a nicety; losing them
    // must never stop the arcade from running.
  }
}

export function createParentMenu({ onMuteChange, onQualityChange }) {
  const root = document.getElementById('parentMenu');
  const prefs = loadPrefs();
  let open = false;

  // `display` is NOT set here, and must not be.
  //
  // An inline `display:grid` beats the UA stylesheet's `[hidden]{display:none}`,
  // so `root.hidden = true` would have no effect and this full-screen overlay
  // would sit invisibly on top of the canvas forever, swallowing every touch.
  // The arcade would be completely unresponsive on the tablet while looking
  // perfectly fine. Visibility is driven explicitly by open()/close() below.
  root.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:60',
    'place-items:center',
    'background:rgba(0,0,0,.5)',
    'pointer-events:auto',
    'font-family:system-ui,-apple-system,sans-serif',
  ].join(';');

  function button(label, onClick, tone = PALETTE.cream) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = [
      `background:${hex(tone)}`,
      `color:${hex(PALETTE.ink)}`,
      'border:0',
      'border-radius:14px',
      'padding:14px 18px',
      'font-size:16px',
      'font-weight:600',
      'cursor:pointer',
      'min-width:132px',
    ].join(';');
    b.addEventListener('click', onClick);
    return b;
  }

  async function render() {
    const buildId = (await getBuildId()) ?? 'unknown';
    const hasUpdate = updateReady();

    root.innerHTML = '';
    const card = document.createElement('div');
    card.style.cssText = [
      `background:${hex(PALETTE.white)}`,
      `color:${hex(PALETTE.ink)}`,
      'padding:22px 24px',
      'border-radius:20px',
      'box-shadow:0 18px 50px rgba(0,0,0,.32)',
      'display:flex',
      'flex-direction:column',
      'gap:12px',
      'align-items:stretch',
      'min-width:280px',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'Arcade settings';
    title.style.cssText = 'font-size:18px;font-weight:700;text-align:center';
    card.appendChild(title);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;justify-content:center';

    row.appendChild(
      button(prefs.muted ? 'Sound: off' : 'Sound: on', () => {
        prefs.muted = !prefs.muted;
        savePrefs(prefs);
        onMuteChange?.(prefs.muted);
        render();
      }),
    );

    const QUALITY = ['auto', 'HIGH', 'MEDIUM', 'LOW'];
    row.appendChild(
      button(`Quality: ${prefs.quality}`, () => {
        prefs.quality = QUALITY[(QUALITY.indexOf(prefs.quality) + 1) % QUALITY.length];
        savePrefs(prefs);
        onQualityChange?.(prefs.quality);
        render();
      }),
    );
    card.appendChild(row);

    if (hasUpdate) {
      card.appendChild(
        button(
          'Install update now',
          () => {
            // Safe here and nowhere else: the panel is only reachable from the
            // home screen or a paused game, never mid-play. Games are lazy
            // chunks, so swapping the cache under a running one can mix
            // versions.
            applyUpdate();
          },
          PALETTE.yellow,
        ),
      );
    }

    const info = document.createElement('div');
    info.textContent = `build ${buildId}`;
    info.style.cssText = 'font:12px ui-monospace,Menlo,monospace;opacity:.55;text-align:center';
    card.appendChild(info);

    const danger = document.createElement('div');
    danger.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:4px';
    danger.appendChild(
      button('Reset & redownload', () => nuke(), PALETTE.orange),
    );
    danger.appendChild(button('Close', () => api.close()));
    card.appendChild(danger);

    root.appendChild(card);
  }

  const api = {
    get isOpen() {
      return open;
    },
    async open() {
      if (open) return;
      open = true;
      await render();
      root.hidden = false;
      root.style.display = 'grid';
    },
    close() {
      open = false;
      root.hidden = true;
      root.style.display = 'none';
      root.innerHTML = '';
    },
    toggle() {
      return open ? api.close() : api.open();
    },
    prefs,
  };

  api.close();
  return api;
}
