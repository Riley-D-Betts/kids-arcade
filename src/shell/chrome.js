// The persistent on-screen chrome: the home button, the parent-gate ring, and
// the rotate hint. All of it is icon-only — no child using this can read.

import { hex, PALETTE } from '../art/palette.js';

/**
 * Home button, top-right.
 *
 * Not bottom-left: that is the palm rest and Silly Drive's steering surface.
 * Not the bottom edge: that is the home-indicator swipe out of the app.
 * Not top-left: that is the status-bar clock and iPadOS window controls.
 *
 * It commits only when BOTH the press and the release land on the button, so a
 * palm brushing past cannot yank a child out of a game mid-play.
 */
export function createHomeButton({ onHome }) {
  const button = document.getElementById('home');
  button.hidden = true;

  button.innerHTML = `
    <svg viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true">
      <circle cx="24" cy="24" r="21" fill="rgba(255,255,255,.82)"/>
      <path d="M24 11 L38 24 H33 V36 H27 V28 H21 V36 H15 V24 H10 Z"
            fill="${hex(PALETTE.ink)}"/>
    </svg>`;

  let armed = false;

  button.addEventListener('pointerdown', (e) => {
    armed = true;
    button.style.transform = 'scale(0.92)';
    e.stopPropagation();
  });

  const disarm = () => {
    armed = false;
    button.style.transform = '';
  };

  button.addEventListener('pointerleave', disarm);
  button.addEventListener('pointercancel', disarm);

  button.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    if (!armed) return;
    disarm();
    onHome();
  });

  return {
    show: () => (button.hidden = false),
    hide: () => (button.hidden = true),
    get element() {
      return button;
    },
  };
}

/**
 * The ring that fills while the parent holds three fingers down. Without it
 * the gesture is invisible and the parent cannot tell a slow gate from a
 * gesture they are performing wrong.
 */
export function createGateRing() {
  const el = document.getElementById('parentRing');
  el.hidden = true;
  el.style.cssText = [
    'position:absolute',
    'left:50%',
    'top:50%',
    'width:96px',
    'height:96px',
    'margin:-48px 0 0 -48px',
    'pointer-events:none',
  ].join(';');

  el.innerHTML = `
    <svg viewBox="0 0 100 100" width="100%" height="100%">
      <circle cx="50" cy="50" r="44" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="7"/>
      <circle id="parentRingArc" cx="50" cy="50" r="44" fill="none"
              stroke="${hex(PALETTE.yellow)}" stroke-width="7" stroke-linecap="round"
              transform="rotate(-90 50 50)"
              stroke-dasharray="276.5" stroke-dashoffset="276.5"/>
    </svg>`;

  const arc = el.querySelector('#parentRingArc');
  const CIRCUMFERENCE = 276.5;

  return {
    set(progress) {
      if (progress <= 0) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      arc.setAttribute('stroke-dashoffset', String(CIRCUMFERENCE * (1 - progress)));
    },
    hide: () => (el.hidden = true),
  };
}

/**
 * Portrait hint. Soft and non-blocking on purpose: the game keeps running and
 * keeps its audio underneath. A modal "please rotate" screen would read to a
 * small child as the app breaking, and they cannot read the reason.
 */
export function createRotateHint() {
  const el = document.getElementById('rotate');
  el.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:calc(env(safe-area-inset-bottom) + 24px)',
    'transform:translateX(-50%)',
    'padding:10px 14px',
    'border-radius:16px',
    'background:rgba(255,255,255,.86)',
    'pointer-events:none',
    'z-index:30',
    'transition:opacity 200ms',
  ].join(';');

  el.innerHTML = `
    <svg viewBox="0 0 64 44" width="72" height="50" aria-hidden="true">
      <rect x="3" y="6" width="24" height="34" rx="4" fill="none"
            stroke="${hex(PALETTE.ink)}" stroke-width="3"/>
      <rect x="35" y="12" width="26" height="20" rx="4" fill="${hex(PALETTE.green)}"/>
      <path d="M28 16 q4 -8 10 -2" fill="none" stroke="${hex(PALETTE.ink)}"
            stroke-width="3" stroke-linecap="round"/>
    </svg>`;

  let visible = false;

  function update() {
    const portrait = window.innerHeight > window.innerWidth;
    if (portrait === visible) return;
    visible = portrait;
    el.hidden = !portrait;
    el.style.opacity = portrait ? '1' : '0';
  }

  update();
  return { update, get visible() { return visible; } };
}
