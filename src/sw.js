/* eslint-env serviceworker */
// Service worker template. tools/vite-plugin-sw.mjs substitutes the two
// placeholders below and emits the result as /sw.js.
//
// Do not write those placeholder tokens anywhere else in this file, including
// in comments: substitution is textual, and a stray copy earlier in the file
// silently absorbs the replacement while the real declaration keeps its
// placeholder. verify-dist checks for exactly that.
//
// This is a CLASSIC service worker on purpose. Module service workers
// (`type: 'module'`) need Safari 16.4, and this project's floor is 15.4 — so
// no ES module syntax, no top-level await.
//
// The whole caching problem here is the simplest one that exists: a single
// origin, no runtime data, every byte known at build time, and a requirement
// that the network is never touched once installed. That is why this is 70
// lines of readable code rather than Workbox and ~15 transitive packages. The
// failure mode it guards against is "an iPad in another house is stuck on an
// old build", and that gets debugged at 2am.

const BUILD_ID = '__BUILD_ID__';
const CACHE = 'arcade-' + BUILD_ID;
const PRECACHE = __PRECACHE__;

// Tell every open page how the install is going, so the boot screen can show a
// real progress ring. On iOS the first launch from the home-screen icon is a
// cold network fetch of everything (the standalone app has its own storage
// container and inherits nothing from the Safari visit), and the parent needs
// to know when it is safe to go offline.
function report(done, total) {
  self.clients.matchAll({ includeUncontrolled: true }).then(function (clients) {
    for (var i = 0; i < clients.length; i++) {
      clients[i].postMessage({ type: 'precache-progress', done: done, total: total });
    }
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      var done = 0;
      // Sequential `cache.put` rather than `cache.addAll` for two reasons:
      // progress reporting, and so that a single 404 identifies itself instead
      // of rejecting the whole batch with no clue which URL failed.
      return PRECACHE.reduce(function (chain, url) {
        return chain.then(function () {
          return fetch(new Request(url, { cache: 'reload' })).then(function (res) {
            if (!res || !res.ok) {
              throw new Error('precache failed ' + url + ' -> ' + (res && res.status));
            }
            return cache.put(url, res).then(function () {
              report(++done, PRECACHE.length);
            });
          });
        });
      }, Promise.resolve());
    }).catch(function (err) {
      // A half-populated cache is worse than none: the app would launch
      // offline and then fail on a missing chunk with no way for a child to
      // recover. Throw the whole thing away and let install fail so the old
      // worker stays in charge.
      return caches.delete(CACHE).then(function () {
        throw err;
      });
    }),
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys.map(function (k) {
            return k !== CACHE && k.indexOf('arcade-') === 0 ? caches.delete(k) : null;
          }),
        );
      })
      .then(function () {
        return self.clients.claim();
      }),
  );
});

self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'skip-waiting') self.skipWaiting();
  if (data.type === 'build-id' && event.source) {
    event.source.postMessage({ type: 'build-id', buildId: BUILD_ID });
  }
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Same-origin only. Nothing in this app talks to another host at runtime.
  if (url.origin !== self.location.origin) return;

  // /cdn-cgi/* is reserved by Cloudflare (challenge platform, RUM beacons,
  // Zaraz). Answering those out of Cache Storage produces a whole class of
  // confusing behaviour, so let them go straight to the network.
  if (url.pathname.indexOf('/cdn-cgi/') === 0) return;

  // Navigations always resolve to the cached shell. In standalone mode there
  // is no address bar, so this is the only entry point that matters — and it
  // must work with the server unreachable.
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match('/index.html').then(function (hit) {
        return hit || fetch(req);
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(url.pathname).then(function (hit) {
      return hit || fetch(req);
    }),
  );
});
