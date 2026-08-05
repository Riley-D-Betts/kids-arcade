// Emits /sw.js with the real precache list and a content-derived build id.
//
// The precache list is built from Rollup's bundle keys, which are ALWAYS
// POSIX-separated on every host OS. This is deliberate and load-bearing: if
// this list were built by walking `dist` with fs.readdirSync + path.join, then
// on Windows it would contain `assets\index-abc123.js`, the worker would
// request `/assets\index-abc123.js`, that would 404, install would fail, and
// the app would have no offline capability. `fs.existsSync` would still return
// true for that path on NTFS, so a filesystem-based check would pass on the
// dev machine and the failure would only surface on the iPad with wifi off.
//
// tools/precache.test.js asserts the shape of every entry as a second line of
// defence.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(here, '..', 'src', 'sw.js');

// Every emitted path becomes a root-relative URL. Anything else is a bug.
//
// The `*` (not `+`) admits the bare '/', which is what a navigation actually
// requests in standalone mode and is therefore required in the list. The
// negative lookahead stops that same `*` from also admitting '//evil.com/x',
// which is a protocol-relative URL, not a path.
export const PRECACHE_ENTRY = /^\/(?!\/)[\w.\-/]*$/;

export function serviceWorker() {
  return {
    name: 'arcade:service-worker',
    // Run after every other plugin's generateBundle so the bundle already
    // contains the icons, the splash images and the manifest.
    enforce: 'post',

    generateBundle(_options, bundle) {
      const urls = new Set(['/']);

      for (const fileName of Object.keys(bundle)) {
        // sw.js must never precache itself — the browser fetches it out of
        // band, and caching it is how a worker pins its own old version.
        if (fileName === 'sw.js') continue;
        urls.add('/' + fileName);
      }

      const precache = [...urls].sort();

      for (const url of precache) {
        if (!PRECACHE_ENTRY.test(url)) {
          this.error(
            `service worker: refusing to emit precache entry ${JSON.stringify(url)} — ` +
              `not a clean root-relative URL. A backslash here means a path was built ` +
              `with path.join instead of taken from a Rollup bundle key.`,
          );
        }
      }

      // Content-derived, not time-derived: an identical build produces an
      // identical id, so a rebuild-and-redeploy of unchanged source does not
      // invalidate every tablet's cache. Hash the file contents, not just the
      // names, so an edit that keeps a filename still bumps the id.
      const hash = createHash('sha256');
      for (const fileName of [...Object.keys(bundle)].sort()) {
        if (fileName === 'sw.js') continue;
        const entry = bundle[fileName];
        hash.update(fileName);
        hash.update(entry.type === 'chunk' ? entry.code : Buffer.from(entry.source));
      }
      const buildId = hash.digest('hex').slice(0, 12);

      // replaceAll, not replace: a string-pattern `replace` substitutes only
      // the first occurrence, so any earlier copy of the token (a comment, for
      // instance) would absorb it and leave the real declaration untouched.
      const source = readFileSync(TEMPLATE, 'utf8')
        .replaceAll('__PRECACHE__', JSON.stringify(precache))
        .replaceAll('__BUILD_ID__', buildId);

      this.emitFile({ type: 'asset', fileName: 'sw.js', source });

      // Written next to the bundle so verify-dist and the e2e test can assert
      // against the same values without re-deriving them.
      this.emitFile({
        type: 'asset',
        fileName: 'build-info.json',
        source: JSON.stringify({ buildId, precache }, null, 2),
      });
    },
  };
}
