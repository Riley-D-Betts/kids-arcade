// Artifact assertions. Runs in `npm run check` AND inside `docker build`, so a
// build that would be broken on the tablet cannot become an image.
//
// Everything here checks a failure that is invisible on the dev machine and
// only shows up on an iPad, usually with wifi off, usually days later.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';
import { readPngHeader } from './png.mjs';
import { PRECACHE_ENTRY } from './vite-plugin-sw.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

const failures = [];
const fail = (msg) => failures.push(msg);

/**
 * Walk dist and return root-relative URLs.
 *
 * `path.join` produces `assets\index-abc.js` on Windows. Any such string that
 * reaches a URL causes a 404 the dev machine cannot reproduce, because
 * `fs.existsSync` happily resolves it on NTFS. Normalising here is the single
 * rule: any path that becomes a URL goes through split(sep).join('/').
 */
function walk(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(abs).isDirectory()) out.push(...walk(abs, rel));
    else out.push(rel.split(sep).join('/'));
  }
  return out;
}

let files;
try {
  files = walk(dist);
} catch {
  console.error('verify-dist: dist/ does not exist. Run `npm run build` first.');
  process.exit(1);
}

const urls = files.map((f) => '/' + f);

// --- build-info + precache list ------------------------------------------

let info;
try {
  info = JSON.parse(readFileSync(join(dist, 'build-info.json'), 'utf8'));
} catch {
  fail('build-info.json missing or unparseable — the service worker plugin did not run.');
}

if (info) {
  if (!/^[0-9a-f]{12}$/.test(info.buildId)) {
    fail(`buildId ${JSON.stringify(info.buildId)} is not a 12-char hex digest.`);
  }

  for (const entry of info.precache) {
    if (!PRECACHE_ENTRY.test(entry)) {
      fail(
        `precache entry ${JSON.stringify(entry)} is not a clean root-relative URL. ` +
          `A backslash here means a path was built with path.join instead of a Rollup bundle key.`,
      );
    }
  }

  // Everything shipped must be reachable offline. The exceptions are the
  // worker itself (fetched out of band; caching it pins its own old version)
  // and build-info.json (a deploy-inspection artifact, not part of the app).
  const precached = new Set(info.precache);
  const exempt = new Set(['/sw.js', '/build-info.json']);
  for (const url of urls) {
    if (exempt.has(url)) continue;
    if (!precached.has(url)) {
      fail(`${url} is in dist but not in the precache list — it would 404 offline.`);
    }
  }

  // '/' is what a navigation actually requests in standalone mode.
  if (!precached.has('/')) fail(`precache list is missing '/'.`);
  if (!precached.has('/index.html')) fail(`precache list is missing '/index.html'.`);
}

// --- service worker -------------------------------------------------------

let sw = '';
try {
  sw = readFileSync(join(dist, 'sw.js'), 'utf8');
} catch {
  fail('sw.js was not emitted.');
}

// Strip comments before checking for module syntax, or prose that merely
// mentions an import trips the check.
const swCode = sw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

if (swCode.includes('__PRECACHE__')) fail('sw.js still contains the __PRECACHE__ placeholder.');
if (swCode.includes('__BUILD_ID__')) fail('sw.js still contains the __BUILD_ID__ placeholder.');
if (/^\s*(import|export)\s/m.test(swCode)) {
  // Module service workers need Safari 16.4; this project's floor is 15.4.
  fail('sw.js contains import/export — it must be a classic worker for Safari 15.4.');
}
if (!/const PRECACHE = \[/.test(swCode)) {
  fail('sw.js has no substituted precache array — the template substitution did not take.');
}

// --- code splitting is real, not nominal ----------------------------------
//
// The trap this exists for: the home screen needs an icon and an accent colour
// for all eight games. If it got those from the game modules, Rollup would
// hoist every game into the entry chunk and the lazy `import()` would still
// "work" — you would get all the complexity of code splitting and none of the
// benefit, and nothing would detect it. Icons therefore live in the entry
// chunk (src/shell/icons.js) and implementations stay lazy.

const GAME_IDS = [
  'balloon-pop',
  'fireworks',
  'memory-match',
  'counting-zoo',
  'fish-catch',
  'shape-sorter',
  'silly-drive',
  'color-mixer',
];

const jsFiles = urls.filter((u) => u.startsWith('/assets/') && u.endsWith('.js'));
const sources = new Map(jsFiles.map((u) => [u, readFileSync(join(dist, u.slice(1)), 'utf8')]));

// The entry is whichever chunk index.html actually loads.
let entryUrl = null;
try {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const match = /<script[^>]+src="([^"]+\.js)"/.exec(html);
  entryUrl = match ? match[1] : null;
} catch {
  /* reported elsewhere */
}

if (!entryUrl) {
  fail('could not find the entry script in index.html.');
} else {
  const entrySource = sources.get(entryUrl) ?? '';
  const chunksById = new Map();

  for (const id of GAME_IDS) {
    const marker = `game-chunk-${id}`;
    if (entrySource.includes(marker)) {
      fail(
        `${id} was hoisted into the entry chunk — its lazy import is not real. ` +
          `Something in the entry graph imports the game module directly ` +
          `(usually the home screen reaching for an icon or a colour).`,
      );
    }
    const owning = jsFiles.filter((u) => u !== entryUrl && sources.get(u).includes(marker));
    if (owning.length === 0) fail(`no chunk contains ${id} — is it in the registry?`);
    if (owning.length > 1) fail(`${id} appears in ${owning.length} chunks: ${owning.join(', ')}`);
    if (owning.length === 1) chunksById.set(id, owning[0]);
  }

  const distinct = new Set(chunksById.values());
  if (chunksById.size === GAME_IDS.length && distinct.size !== GAME_IDS.length) {
    fail(
      `expected ${GAME_IDS.length} separate game chunks, found ${distinct.size} — ` +
        `some games were merged into a shared chunk.`,
    );
  }
}

// --- icons ----------------------------------------------------------------

const REQUIRED_ICONS = [
  ['/icons/apple-touch-icon-180.png', 180],
  ['/icons/apple-touch-icon-152.png', 152],
  ['/icons/icon-192.png', 192],
  ['/icons/icon-512.png', 512],
  ['/icons/icon-512-maskable.png', 512],
];

for (const [url, size] of REQUIRED_ICONS) {
  if (!urls.includes(url)) {
    fail(`${url} was not emitted.`);
    continue;
  }
  const header = readPngHeader(readFileSync(join(dist, url.slice(1))));
  if (header.width !== size || header.height !== size) {
    // iOS silently falls back to a screenshot-derived icon when the declared
    // size and the real size disagree.
    fail(`${url} is ${header.width}x${header.height}, expected ${size}x${size}.`);
  }
}

if (!urls.some((u) => u.startsWith('/icons/splash-'))) {
  fail('no splash images were emitted — iOS would show a blank screen on launch.');
}

// --- manifest -------------------------------------------------------------

try {
  const mf = JSON.parse(readFileSync(join(dist, 'app.webmanifest'), 'utf8'));
  if (mf.start_url !== '/') fail(`manifest start_url is ${mf.start_url}, expected '/'.`);
  if (mf.display !== 'standalone') fail(`manifest display is ${mf.display}.`);
  if (!/^#[0-9a-f]{6}$/.test(mf.background_color)) {
    fail(`manifest background_color ${mf.background_color} is not a hex colour.`);
  }
  for (const icon of mf.icons) {
    if (!urls.includes(icon.src)) fail(`manifest references ${icon.src}, which is not in dist.`);
  }
} catch (err) {
  fail(`app.webmanifest missing or invalid: ${err.message}`);
}

// --- index.html -----------------------------------------------------------

try {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const need = [
    ['rel="manifest"', 'manifest link'],
    ['apple-mobile-web-app-capable', 'iOS standalone meta'],
    ['apple-touch-icon', 'apple-touch-icon link'],
    ['apple-touch-startup-image', 'splash screen links'],
    ['viewport-fit=cover', 'viewport-fit=cover (safe-area insets need it)'],
    ['black-translucent', 'status bar style'],
  ];
  for (const [needle, label] of need) {
    if (!html.includes(needle)) fail(`index.html is missing ${label}.`);
  }
  if (/<script(?![^>]*type="module")[^>]*\ssrc=/.test(html)) {
    fail('index.html has a non-module script tag.');
  }
} catch (err) {
  fail(`index.html unreadable: ${err.message}`);
}

// --- report ---------------------------------------------------------------

if (failures.length) {
  console.error(`\nverify-dist: ${failures.length} problem(s)\n`);
  for (const f of failures) console.error('  x ' + f);
  console.error('');
  process.exit(1);
}

console.log(
  `verify-dist: ok — ${urls.length} files, ${info?.precache.length ?? 0} precached, build ${info?.buildId}`,
);
