// On-screen debug console, enabled with ?debug=1.
//
// There is no remote-debug path from a Windows machine to iOS Safari, and in
// standalone mode there is no address bar and no way to open devtools at all.
// Without this, a failure on the tablet is a black screen and a guess. Built
// now rather than later because every phase after this one is debugged on the
// iPad.

const MAX_LINES = 40;

export function isDebug() {
  return new URLSearchParams(window.location.search).get('debug') === '1';
}

export function createDevHud({ renderer, quality, clock }) {
  if (!isDebug()) {
    return { log: () => {}, frame: () => {}, enabled: false };
  }

  const root = document.createElement('div');
  root.id = 'devHud';
  root.style.cssText = [
    'position:fixed',
    'left:0',
    'top:env(safe-area-inset-top)',
    'max-width:52vw',
    'max-height:60vh',
    'overflow:hidden',
    'font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace',
    'color:#fff',
    'background:rgba(0,0,0,.62)',
    'padding:6px 8px',
    'z-index:100',
    'pointer-events:none',
    'white-space:pre-wrap',
    'word-break:break-word',
  ].join(';');

  const statsEl = document.createElement('div');
  statsEl.style.cssText = 'font-weight:700;margin-bottom:4px';
  const logEl = document.createElement('div');
  root.append(statsEl, logEl);
  document.body.appendChild(root);

  const lines = [];
  function push(kind, args) {
    const text = args
      .map((a) => {
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'object') {
          try {
            return JSON.stringify(a);
          } catch {
            return String(a);
          }
        }
        return String(a);
      })
      .join(' ');
    lines.push(`${kind} ${text}`);
    if (lines.length > MAX_LINES) lines.shift();
    logEl.textContent = lines.join('\n');
  }

  // Capture rather than replace, so real devtools still work when available.
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...a) => {
    push('E', a);
    origError.apply(console, a);
  };
  console.warn = (...a) => {
    push('W', a);
    origWarn.apply(console, a);
  };
  window.addEventListener('error', (e) => push('E', [e.message, `${e.filename}:${e.lineno}`]));
  window.addEventListener('unhandledrejection', (e) => push('E', ['unhandled', e.reason]));

  // Frame-time stats, updated a few times a second rather than every frame.
  let acc = 0;
  let frames = 0;
  let worst = 0;

  return {
    enabled: true,
    log: (...a) => push('L', a),

    frame(frameMs) {
      acc += frameMs;
      frames++;
      worst = Math.max(worst, frameMs);
      if (acc < 400) return;

      const fps = (frames / acc) * 1000;
      const info = renderer.info;
      statsEl.textContent =
        `${fps.toFixed(0)}fps (worst ${worst.toFixed(0)}ms)  work ${quality.workMs.toFixed(1)}ms\n` +
        `tier ${quality.tier.name}${quality.locked ? ' (locked)' : ''}  dpr ${renderer.getPixelRatio()}\n` +
        `geo ${info.memory.geometries}  tex ${info.memory.textures}  ` +
        `prog ${info.programs?.length ?? 0}  calls ${info.render.calls}\n` +
        `t ${clock.time.toFixed(1)}s  frame ${clock.frame}`;

      acc = 0;
      frames = 0;
      worst = 0;
    },
  };
}
