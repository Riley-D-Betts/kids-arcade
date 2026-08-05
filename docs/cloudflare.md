# Cloudflare Tunnel setup

Everything here was checked against live Cloudflare documentation. Where a
claim could not be confirmed, it says so. Cloudflare renames and removes
dashboard features often, so if a path below does not exist, use the
dashboard's search box rather than assuming you are in the wrong place.

Replace `arcade.example.com` with your hostname throughout.

---

## 1. Run it

`docker-compose.yml` in the repo root already contains both services. Put your
tunnel token in a `.env` file next to it:

```
TUNNEL_TOKEN=eyJhIjoi...
```

```powershell
# chmod 600 equivalent; .env is already in .gitignore
docker compose up -d --build
```

The arcade container publishes **no host port**. Docker's embedded DNS resolves
the service name, so cloudflared reaches it at `http://arcade:8080` over the
private `edge` bridge network. `netstat` on the server will show no listener
for 8080, which is the correct end state — the only way in is the tunnel.

**Ingress:** point the hostname at `http://arcade:8080`.

- **Dashboard-managed tunnel** (you have a long `eyJ...` token and edit
  hostnames in the Zero Trust UI): set the public hostname there. Service type
  HTTP, URL `arcade:8080`.
- **Locally-managed tunnel** (you have a `config.yml` and a `<uuid>.json`
  credentials file): add an ingress rule. The catch-all `- service: http_status:404`
  must stay last or cloudflared refuses to start.

> A dashboard-managed tunnel **ignores** the `ingress:` block in a local
> `config.yml`. That is the most common "I changed the config and nothing
> happened" trap.

No `originRequest` tuning is needed. The defaults (30s connect, 1m30s keepalive,
`noTLSVerify: false`, `http2Origin: false`) are correct for a plain-HTTP origin
on the same Docker network.

---

## 2. Cloudflare settings that break this app

Only one of these is on by default, but all four are worth turning off.

### Replace Insecure JavaScript Libraries — **ON by default on Free plans**

**Security → Settings → Replace insecure JavaScript libraries → Off**

This is the one you almost certainly have on right now. It rewrites your HTML
and forces Cloudflare to decompress and recompress every response. It cannot be
scoped away with a Configuration Rule, so it has to be off zone-wide.

### Rocket Loader — off

**Speed → Settings → Content Optimization → Rocket Loader → Off**

Cloudflare documents nothing about how it treats ES modules either way. What it
definitely is: a content-altering HTML rewriter that defers script execution and
costs you clean passthrough. It buys nothing for a Vite module bundle, and it
puts the timing of `serviceWorker.register()` in someone else's hands. Off.

### Email Obfuscation — off

**Scrape Shield → Email Address Obfuscation → Off**

Injects `/cdn-cgi/scripts/.../email-decode.min.js` into your HTML. That
reference gets precached into the offline `index.html` and then 404s on a plane.

### Always Online — **must stay OFF**

**Caching → Configuration → Always Online**

Off by default, and it must stay that way. When enabled it serves
Internet-Archive-derived content when the origin is unreachable — and the tunnel
going down during a redeploy is a normal event. A service worker installing
against an archive-derived shell would precache asset hashes that never existed
on this origin, producing a permanently broken offline app.

### Bot Fight Mode — off

Challenges return HTML. If a service worker `fetch()` for an asset gets
challenged, that HTML lands in Cache Storage under the asset's URL.

### Also check after your first deploy

**Security → Events**, filtered to your home IP. The Cloudflare Free Managed
Ruleset is deployed by default with a Block action, and a blocked request
returns an HTML error page that the worker would happily cache as if it were a
JavaScript file.

---

## 3. Caching

### Browser Cache TTL → Respect Existing Headers

**Caching → Configuration → Browser Cache TTL → Respect Existing Headers**

The default is 4 hours on every plan. Set this so that anything you forget to
put a header on is not silently given a 4-hour browser cache.

**Your `sw.js` and `index.html` are probably already fine without this.** Origin
Cache Control is enabled by default on Free/Pro/Business, and since Cloudflare's
2026-05-26 cache change, responses that carry `no-cache` are in the class that
skips browser cache TTL entirely. Set it anyway — it is free — but do not
believe anyone (including an earlier draft of this document) who tells you this
is what is pinning a stale build. Section 5 shows you the truth.

Where it does genuinely bite: responses Cloudflare declines to cache for **size**
reasons return `BYPASS` but *do* get browser cache TTL applied.

### Cache Rule for the control files

**Caching → Cache Rules → Create rule**

```
(http.request.uri.path in {"/" "/index.html" "/sw.js" "/app.webmanifest" "/build-info.json"})
```

- Cache eligibility: **Eligible for cache**
- Edge TTL: **Respect origin TTL**
- Browser TTL: **Respect origin TTL**
- Respect Strong ETags: **On**

The `in {…}` operator takes a space-separated list. Include `"/"` alongside
`"/index.html"` — a navigation in standalone mode requests the bare `/`, and a
rule matching only `/index.html` misses it entirely.

"Eligible for cache" is not a mistake: the origin sends `no-cache,
must-revalidate`, which means the edge may store it but must revalidate on every
request. It never serves stale.

Turning on **Respect Strong ETags** is worth it for a second reason: its
documented side effect is disabling Rocket Loader, Email Obfuscation and
Automatic HTTPS Rewrites for matching traffic — three of this document's
recommendations enforced on exactly the paths that matter.

---

## 4. Do not put Cloudflare Access in front of this

An interactive auth gate is incompatible with an offline PWA used by a child who
cannot read:

- A cold launch in standalone mode redirects to a login page with no address bar
  and no way back.
- `CF_Authorization` defaults to a 24-hour lifetime, so it expires constantly.
- The service worker's `fetch()` calls get HTML login pages instead of assets,
  and caches them.
- Service tokens require a request header, which a browser navigation cannot send.

For a home arcade on an obscure hostname with no data and no write endpoints,
the honest recommendation is **no auth**. If you want something, use a WAF IP
rule rather than Access.

---

## 5. Verify it survived the edge

Run these against the **public** hostname, from PowerShell:

```powershell
curl.exe -s -D - -o NUL https://arcade.example.com/
curl.exe -s -D - -o NUL https://arcade.example.com/sw.js
curl.exe -s -D - -o NUL https://arcade.example.com/app.webmanifest
curl.exe -s -D - -o NUL https://arcade.example.com/assets/<a-real-hashed-file>.js
curl.exe -s    https://arcade.example.com/build-info.json
```

| Path | `content-type` | `cache-control` | healthy `cf-cache-status` |
|---|---|---|---|
| `/` | `text/html` | `no-cache, must-revalidate` | `DYNAMIC`, `BYPASS`, `MISS` or `REVALIDATED` |
| `/sw.js` | `application/javascript` | `no-cache, must-revalidate` | `BYPASS` or `REVALIDATED` |
| `/app.webmanifest` | `application/manifest+json` | `no-cache` | `BYPASS` or `REVALIDATED` |
| `/assets/*` | `application/javascript` | `public, max-age=31536000, immutable` | `HIT` or `MISS` |

`REVALIDATED` is **healthy**, not an alarm.

The real red flag is not a status string on its own — it is `HIT` **together
with** a non-zero, increasing `age` **and** a `cache-control` that no longer says
`no-cache`. That combination means a Cache Everything rule is caching your HTML.

Also confirm nothing was injected:

```powershell
curl.exe -s https://arcade.example.com/ | Select-String "cdn-cgi"
```

Any hit means a content-altering feature is still on. `email-decode`, `zaraz`,
and `rocketloader` are the likely culprits.

---

## 6. When the tablet is stuck on an old build

Work down this list in order — the first cause is by far the most common.

1. **The new worker installed but is waiting.** The old worker stays in charge
   until every window closes. Force-quit Arcade from the app switcher (swipe up
   and away — not just going to the home screen) and relaunch.
2. **iOS never ran the update check**, because the tablet was offline every time
   it launched. Launch it on Wi-Fi, leave it open ~5 seconds, force-quit,
   relaunch.
3. **Storage was evicted.** iOS reclaims Cache Storage under pressure. Relaunch
   on Wi-Fi and wait for the yellow progress bar to finish.
4. **Only then suspect the edge.** Run the section 5 checks.

Nuclear option: the parent menu (three-finger hold) has a reset that unregisters
every worker and deletes every cache. `/?sw=off` does the same thing in Safari —
but note it does **not** help the installed app, because an iOS home-screen web
app has its own storage container that Safari cannot reach.

Confirm which build is live:

```powershell
curl.exe -s https://arcade.example.com/build-info.json
```

and compare it to the build id shown in the parent menu on the tablet.
