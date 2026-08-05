// The only text in this product.
//
// It is shown exclusively in browser mode. Once the app is added to the home
// screen, every launch is standalone, so a child's path through the arcade can
// never reach this. It is a note from the app to the parent, once.
//
// iOS Safari has no `beforeinstallprompt` — there is no way to trigger the
// install from script. The parent has to be told where the button is, and on
// an iPad the Share button lives in the TOP toolbar, so the arrow points up.

import { hex, BRAND, PALETTE } from '../art/palette.js';

function isStandalone() {
  return (
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  );
}

function isIOS() {
  // iPadOS 13+ reports a desktop Safari UA, so the touch-point check is the
  // reliable half of this test.
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function maybeShowInstallGuide() {
  if (isStandalone()) return false;
  if (sessionStorage.getItem('arcade.installGuideDismissed')) return false;

  const wrap = document.createElement('div');
  wrap.id = 'installGuide';
  wrap.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:50',
    'display:grid',
    'place-items:center',
    'background:rgba(0,0,0,.45)',
    'font-family:system-ui,-apple-system,sans-serif',
    '-webkit-user-select:none',
    'user-select:none',
  ].join(';');

  const ios = isIOS();
  const card = document.createElement('div');
  card.style.cssText = [
    `background:${hex(PALETTE.cream)}`,
    `color:${hex(PALETTE.ink)}`,
    'max-width:min(520px,86vw)',
    'padding:28px 30px',
    'border-radius:22px',
    'box-shadow:0 18px 50px rgba(0,0,0,.3)',
    'text-align:center',
    'line-height:1.5',
    'font-size:17px',
  ].join(';');

  card.innerHTML = ios
    ? `
      <div style="font-size:40px;line-height:1;margin-bottom:6px">&#8593;</div>
      <h1 style="margin:0 0 10px;font-size:22px">Add Arcade to the Home Screen</h1>
      <p style="margin:0 0 12px">
        Tap the <strong>Share</strong> button in the toolbar above, then
        <strong>Add to Home Screen</strong>.
      </p>
      <p style="margin:0 0 18px;font-size:15px;opacity:.75">
        Then open Arcade <strong>from its new icon once while on Wi&#8209;Fi</strong> and
        wait for the yellow bar to finish. That first launch is what downloads the
        games &mdash; after it, Arcade works with no internet at all.
      </p>`
    : `
      <h1 style="margin:0 0 10px;font-size:22px">Install Arcade</h1>
      <p style="margin:0 0 18px">
        Use your browser&rsquo;s <strong>Install</strong> or <strong>Add to Home Screen</strong>
        option, then open it once while online so it can download the games.
      </p>`;

  const button = document.createElement('button');
  button.textContent = 'Got it';
  button.style.cssText = [
    `background:${hex(BRAND)}`,
    `color:${hex(PALETTE.ink)}`,
    'border:0',
    'border-radius:14px',
    'padding:13px 30px',
    'font-size:17px',
    'font-weight:600',
    'cursor:pointer',
  ].join(';');
  button.addEventListener('click', () => {
    sessionStorage.setItem('arcade.installGuideDismissed', '1');
    wrap.remove();
  });

  card.appendChild(button);
  wrap.appendChild(card);
  document.body.appendChild(wrap);
  return true;
}
