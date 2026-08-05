# Cloudflare Tunnel + Edge Configuration for an Offline-First PWA

**Scope:** cloudflared deployment, ingress config, and every Cloudflare zone setting that can silently break a service-worker-backed Three.js PWA on an iPad.

**Verification legend used throughout:**
- ✅ **VERIFIED** — confirmed against `developers.cloudflare.com` during this session (docs last-updated dates in 2026).
- ⚠️ **PARTIAL** — the doc confirms the mechanism but not the specific edge case; I say so explicitly.
- 🧠 **RECALLED** — from memory/community reports, not confirmed in current docs. Treat as "probably true, verify with the curl checks in §5."

Replace `arcade.example.com` with your real hostname and `example.com` with your zone throughout.

---

## 0. The one-paragraph version

Put cloudflared in the **same compose file** as the arcade on a private bridge network, publish **no host ports**, and point the ingress at `http://arcade:8080`. Then, in the Cloudflare dashboard, the single most important change is **Caching → Configuration → Browser Cache TTL → "Respect Existing Headers"** — the default is **4 hours on every plan** and it will rewrite your `no-cache` on `sw.js` into a 4-hour browser cache, which is precisely the "stale service worker pinned forever" failure you are trying to prevent. Then turn **off** Rocket Loader, Email Obfuscation, Bot Fight Mode, Automatic HTTPS Rewrites, Cloudflare Fonts, and Replace Insecure JS Libraries, because each of them rewrites your HTML (and forces Cloudflare to decompress and recompress your responses). Do **not** put Cloudflare Access in front of it.

---

## 1. cloudflared deployment shape

### 1.1 Recommendation: **(a) sidecar in the same `docker-compose.yml`**

| | (a) Sidecar in the arcade's compose file | (b) Existing standalone cloudflared |
|---|---|---|
| Host ports published | **Zero.** Arcade is only reachable over the compose network. | Zero, *if* you attach it to a shared network. Often people cheat and publish `8080:8080`, which defeats the point. |
| Failure blast radius | `docker compose down` takes the tunnel down with the app — no orphan tunnel serving 502s. | Tunnel stays up when the arcade is down → visitors get **502 Bad Gateway** instead of nothing. |
| Config lives with the app | Yes — one directory, one `git` repo, one restore. | Config split across two places; easy to redeploy the arcade and forget the ingress. |
| Multiple services behind one tunnel | Needs one cloudflared per compose stack (fine — tunnels are free and unlimited). | Cleaner if you already run 5 other services through it. |
| `depends_on: service_healthy` gating | Works. cloudflared won't connect until `/healthz` passes → no 502 window on boot. | Not possible across compose projects. |

**Choose (a)** unless you already have a working standalone cloudflared with several hostnames on it, in which case (b) with an **external network** is fine and is given below. Do not mix: if you go with (a), remove `arcade.example.com` from the old tunnel's ingress first, or you'll have two connectors fighting over the hostname.

### 1.2 Option A — sidecar, dashboard-managed (token) tunnel — **recommended**

`docker-compose.yml`:

```yaml
name: arcade

services:
  arcade:
    # build: .          # if you build locally
    image: arcade:latest
    container_name: arcade
    restart: unless-stopped

    # NOTHING is published to the host. No `ports:` key at all.
    # `expose` is documentation-only for bridge networks, but keep it:
    # it makes the intent obvious to future-you at 11pm.
    expose:
      - "8080"

    networks:
      - edge

    # nginx-unprivileged:alpine ships BusyBox wget; no extra deps needed.
    healthcheck:
      test: ["CMD-SHELL", "wget -q -O - http://127.0.0.1:8080/healthz | grep -q ok"]
      interval: 30s
      timeout: 3s
      retries: 3
      start_period: 5s

    # Optional hardening for a static-file container:
    read_only: true
    tmpfs:
      - /tmp
      - /var/cache/nginx
      - /var/run
    security_opt:
      - no-new-privileges:true

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: cloudflared
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      # Put the real token in a sibling .env file — never in this YAML.
      TUNNEL_TOKEN: ${TUNNEL_TOKEN:?set TUNNEL_TOKEN in .env}
      TUNNEL_TRANSPORT_PROTOCOL: auto   # set to http2 if your router blocks UDP/7844
      TUNNEL_METRICS: 0.0.0.0:2000
      TUNNEL_LOGLEVEL: info
      NO_AUTOUPDATE: "true"
    networks:
      - edge
    depends_on:
      arcade:
        condition: service_healthy
    security_opt:
      - no-new-privileges:true

networks:
  edge:
    driver: bridge
```

`.env` (same directory, `chmod 600`, and add to `.gitignore`):

```
TUNNEL_TOKEN=eyJhIjoiXXXXXXXXXXXXXXXXXXXXXXXXXXXX...
```

**How the arcade is reachable without publishing a port:** Docker's embedded DNS resolves the *service name* `arcade` (and the container name) to the container's IP on the `edge` bridge network. cloudflared is on that same network, so `http://arcade:8080` works. Nothing is bound on the host — `netstat` on the server will show no listener for 8080. That is the correct end state.

**Verified:** the `cloudflare/cloudflared` image and `tunnel --no-autoupdate run` + `TUNNEL_TOKEN` env-var form are the documented Docker pattern ✅ ([run parameters](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/)). `--token-file` / `TUNNEL_TOKEN_FILE` also exists if you prefer a Docker secret (requires cloudflared ≥ 2025.4.0) ✅.

### 1.3 Option A′ — sidecar, **locally-managed** (`config.yml`) tunnel

Same `arcade` service; replace the `cloudflared` service with:

```yaml
  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: cloudflared
    restart: unless-stopped
    command: tunnel --no-autoupdate --config /etc/cloudflared/config.yml run
    volumes:
      - ./cloudflared:/etc/cloudflared:ro
    networks:
      - edge
    depends_on:
      arcade:
        condition: service_healthy
```

`./cloudflared/config.yml`:

```yaml
tunnel: 6ff42ae2-765d-4adf-8112-31c55c1551ef
credentials-file: /etc/cloudflared/6ff42ae2-765d-4adf-8112-31c55c1551ef.json
metrics: 0.0.0.0:2000
no-autoupdate: true

# Applies to every ingress rule unless overridden per-rule.
originRequest:
  connectTimeout: 10s
  tcpKeepAlive: 30s
  keepAliveTimeout: 90s
  keepAliveConnections: 100
  disableChunkedEncoding: false
  http2Origin: false
  noTLSVerify: false

ingress:
  - hostname: arcade.example.com
    service: http://arcade:8080

  # Catch-all is MANDATORY and must be last, or cloudflared refuses to start.
  - service: http_status:404
```

`./cloudflared/6ff42ae2-….json` is the credentials file produced by `cloudflared tunnel create`. Mount read-only, `chmod 600`, never commit.

You still need the DNS record: `cloudflared tunnel route dns <tunnel-name> arcade.example.com` (creates a proxied CNAME to `<uuid>.cfargotunnel.com`).

**Which one do you have?** If your existing setup has a `TUNNEL_TOKEN` / a long `eyJ…` string and you edit hostnames in the Zero Trust dashboard → dashboard-managed. If you have a `config.yml` with an `ingress:` list and a `*.json` credentials file → locally-managed. **A dashboard-managed tunnel ignores the `ingress:` block in a local `config.yml`.** That is the single most common "I changed the config and nothing happened" trap. ✅ (documented behaviour of remotely-managed tunnels)

### 1.4 Option B — keep your existing standalone cloudflared

Create the shared network once:

```powershell
docker network create arcade_edge
```

Arcade's `docker-compose.yml`:

```yaml
name: arcade
services:
  arcade:
    image: arcade:latest
    container_name: arcade
    restart: unless-stopped
    expose:
      - "8080"
    networks:
      - arcade_edge
networks:
  arcade_edge:
    external: true
    name: arcade_edge
```

Your existing cloudflared compose file — add the network:

```yaml
services:
  cloudflared:
    # ...your existing config...
    networks:
      - default
      - arcade_edge
networks:
  arcade_edge:
    external: true
    name: arcade_edge
```

Then `docker compose up -d` **both** stacks and add the public hostname / ingress rule pointing at `http://arcade:8080`.

**The gotcha that will bite you:** if your existing cloudflared runs with `network_mode: host`, it **cannot** resolve `arcade` — Docker's embedded DNS does not exist on the host network. You have three choices, in order of preference:
1. Drop `network_mode: host` and attach it to `arcade_edge` (do this).
2. Point the ingress at `http://172.17.x.y:8080` — brittle, IPs change on restart. Don't.
3. Publish `127.0.0.1:8080:8080` on the arcade and use `http://127.0.0.1:8080`. This binds to loopback only, so it is not internet-exposed, but it does mean anything else on the box can reach it. Acceptable fallback, not ideal.

---

## 2. Ingress rule and `originRequest`

### 2.1 The rule

**Locally-managed (`config.yml`):**

```yaml
ingress:
  - hostname: arcade.example.com
    service: http://arcade:8080
    originRequest:
      connectTimeout: 10s
      keepAliveTimeout: 90s
      keepAliveConnections: 100
      tcpKeepAlive: 30s
      # everything else stays at its default
  - service: http_status:404
```

**Dashboard-managed:** Zero Trust → **Networks → Tunnels** → your tunnel → **Public Hostnames** → *Add a public hostname*:

- **Subdomain:** `arcade`  **Domain:** `example.com`  **Path:** *(leave empty — do not set a path, it will break `/assets/` and `/sw.js` routing)*
- **Type:** `HTTP`  **URL:** `arcade:8080`  ← hostname + port, **no scheme**
- **Additional application settings** — see the table below.

### 2.2 Every `originRequest` option that matters here

All defaults below are ✅ **VERIFIED** against the [origin parameters reference](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/).

| YAML key | Dashboard label | Default | **Set it?** | Why |
|---|---|---|---|---|
| `noTLSVerify` | No TLS Verify | `false` | **Leave `false`. Do nothing.** | This only applies when the service scheme is `https://`. Your service is `http://arcade:8080`, so cloudflared never performs a TLS handshake to the origin and this flag is a **no-op**. Setting it to `true` doesn't help and makes your config look like it's doing something it isn't. Ignore every blog post that tells you to enable it. |
| `originServerName` | Origin Server Name | `""` | Leave empty | Same reason — TLS-only. |
| `httpHostHeader` | HTTP Host Header | `""` | **Leave empty.** | When empty, cloudflared forwards the **original public `Host`** (`arcade.example.com`). Your nginx has one `server` block and matches everything, so it doesn't care. **Leave it empty deliberately** — if you set it to `arcade`, and you ever add a redirect or absolute-URL rewrite in nginx, nginx will generate `http://arcade/...` and the iPad will try to load a hostname that doesn't exist. You'd only set this if your nginx used `server_name`-based vhosts. |
| `connectTimeout` | Connect Timeout | `30s` | **`10s`** | Container-to-container TCP connect on the same bridge is sub-millisecond. 30s means a dead origin makes the iPad spin for half a minute before showing an error. 10s fails fast into a clean 502. |
| `tlsTimeout` | TLS Timeout | `10s` | Leave | Unused (plain HTTP). |
| `tcpKeepAlive` | TCP Keep Alive Interval | `30s` | Leave `30s` | Fine. |
| `keepAliveTimeout` | Idle Connection Expiration Time | `1m30s` | Leave (or set `90s` explicitly) | Keeps warm connections to nginx. Matters on a cold app launch where the SW fires 40+ parallel asset fetches. |
| `keepAliveConnections` | Keep Alive Connections | `100` | Leave `100` | A Three.js first-install precache can burst dozens of concurrent requests. 100 is comfortable. Do **not** lower it. |
| `http2Origin` | HTTP2 connection | `false` | **Leave `false`.** | This makes cloudflared speak HTTP/2 to the origin. `nginx-unprivileged` does not enable cleartext h2c unless you explicitly configure `http2 on;`, so turning this on will most likely produce a hard connection failure or protocol error. There is **no benefit** here — cloudflared already multiplexes over the tunnel to the edge; HTTP/1.1 keepalive to a local container is not your bottleneck. |
| `disableChunkedEncoding` | Disable Chunked Encoding | `false` | **Leave `false`.** | This exists for WSGI/old Python origins that mishandle chunked bodies. nginx handles chunked correctly, and disabling it forces cloudflared to buffer responses to compute `Content-Length`, which adds latency to your large `.glb`/texture assets. |
| `noHappyEyeballs` | No Happy Eyeballs | `false` | Leave | Irrelevant on a single-address container. |
| `access` | Protect with Access | `""` | **Leave empty** | See §4 — do not enable. |

### 2.3 Does the service worker or manifest need anything special in the ingress?

**No.** ✅ This is worth stating plainly because it's a common source of cargo-culted config:

- cloudflared is a **transparent HTTP proxy**. It does not modify response bodies, does not strip or add response headers, and does not care about `Content-Type`. `Service-Worker-Allowed: /` and `Content-Type: application/manifest+json` pass through untouched.
- There is no "enable service workers" toggle at the tunnel layer. Service workers are a browser feature gated on **secure context** (HTTPS), which you get for free from the Cloudflare edge cert.
- Everything that can break the SW happens **at the Cloudflare edge (§3)**, not in the tunnel.

The one tunnel-layer thing that *would* break it: setting a **Path** on the public hostname (e.g. `Path: /app`). That scopes the ingress rule and `/sw.js` at the root would 404. Leave Path empty.

---

## 3. Cloudflare edge settings — the ones that break this app

> **Dashboard navigation caveat:** Cloudflare is mid-migration to a reorganised dashboard. Docs currently describe both. Where the two differ I give both. If a path doesn't match what you see, use the **search box at the top of the dashboard** — typing the feature name jumps straight to it. That is more reliable than any written path right now.

### 3.1 🔴 Browser Cache TTL — **the critical one. Fix this first.**

**What it does:** A zone-level setting that rewrites the `Cache-Control` header Cloudflare sends to the *browser*.

**The facts (✅ VERIFIED, [Edge and Browser Cache TTL](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/)):**
- The **default Browser Cache TTL is 4 hours**, and the docs state this is 4 hours on **Free, Pro, Business, and Enterprise** — this is not a Free-plan-only problem, and it is not "off by default."
- Cloudflare overrides your origin headers when **"the value of the `Expires` or `Cache-Control` header from the origin web server is less than the Browser Cache TTL Cloudflare setting"**, or when the origin sends no such header.
- `no-cache, must-revalidate` is, for this comparison, a freshness lifetime of **zero** — which is less than 4 hours. **You are on the wrong side of that comparison.**
- **"Respect Existing Headers" is an available value, on all plans**, and the docs are explicit: *"Cloudflare does not override or insert `Cache-Control` headers if you set Browser Cache TTL to Respect Existing Headers."* ✅

**Why this is the product-killing setting:** if the iPad receives `Cache-Control: max-age=14400` on `/sw.js`, then for the next four hours Safari will not even ask the network for the service worker script. The browser's own SW update check is an HTTP fetch, and it is subject to HTTP caching. You deploy a fix, the child launches the app, the SW update check is served from Safari's disk cache, `sw.js` looks byte-identical, no update is installed. On a tablet that is opened for 20 minutes twice a day and is often offline, the four-hour window is effectively permanent. Same story for `index.html`.

> ⚠️ **PARTIAL — the honest caveat.** Cloudflare's docs describe the override rule but do **not** state whether the Browser Cache TTL override is applied to responses that were never cacheable at the edge (`cf-cache-status: DYNAMIC`/`BYPASS`). Multiple third-party write-ups claim it only touches cacheable assets, which would mean `index.html` (HTML, never cached by default) is safe while `/sw.js` (`.js` **is** in the default cached-extension list) is not. **I could not confirm this in official docs and I am not willing to bet your update mechanism on it.** The fix below is safe under either interpretation, so apply it regardless and then confirm empirically with the curl in §5.

**The fix — do all three:**

**(1) Zone setting.** Dashboard → your domain → **Caching → Configuration** (new dashboard: **Cache → Configuration**) → **Browser Cache TTL** → select **`Respect Existing Headers`** → Save.

Via API if you prefer:
```powershell
curl.exe -sS -X PATCH "https://api.cloudflare.com/client/v4/zones/<ZONE_ID>/settings/browser_cache_ttl" `
  -H "Authorization: Bearer <API_TOKEN>" `
  -H "Content-Type: application/json" `
  --data '{"value":0}'
```
(`0` is the API representation of "Respect Existing Headers" — 🧠 RECALLED; confirm the response body echoes what you expect.)

**(2) A Cache Rule that pins the behaviour** for the PWA control files, so a future dashboard click can't undo it (see §3.4).

**(3) Verify with curl** (§5). This is not optional — this is the one setting where you must see the bytes.

### 3.2 🔴 Rocket Loader — turn OFF

**What it does (✅ VERIFIED):** *"Rocket Loader prioritizes your website's content by deferring the loading of **all** of your JavaScript until after rendering."* It does this by **rewriting your HTML** — it replaces `<script>` tags with its own placeholder type and injects a loader script that re-executes them later, out of the browser's normal parse-and-execute order. Cloudflare's own docs describe it as **Beta** and *"an experimental feature that modifies the loading and execution flow of JavaScript,"* and warn that *"not all scripts work with this feature."* ✅

**Why it breaks a Three.js ES-module PWA specifically** (🧠 RECALLED — Cloudflare's docs do **not** document `type="module"` behaviour either way; this is from the mechanism plus widespread community reports):

1. **Vite emits `<script type="module" crossorigin src="/assets/index-<hash>.js">`.** ES modules already have deferred, ordered, once-only execution semantics defined by the spec. Rocket Loader's rewriting either (a) leaves module scripts alone — in which case you get zero benefit and a pointless HTML rewrite, or (b) touches them, in which case the module graph's execution order and `import.meta.url` resolution are no longer guaranteed. Neither outcome is worth the risk.
2. **Service worker registration is the concrete casualty.** Registration code typically runs on `window.load` or immediately at module evaluation. If Rocket Loader defers or re-orders it, `navigator.serviceWorker.register()` can fire after the load event has already passed, so a `load`-gated registration never runs at all. **Symptom: the app works online forever and never works offline, with no error in the console.** This is the worst class of bug — silent, and only visible on a plane.
3. **Anything reading the DOM early breaks.** Three.js needs a `<canvas>` (or a container to append one to) and needs `clientWidth`/`clientHeight` to size the renderer and set the camera aspect. Reordered execution against a not-yet-parsed DOM gives you `null` canvas → **white screen**, or a `0×0` canvas → **black screen with audio**.
4. **It is a content-altering feature**, which means Cloudflare must **decompress and recompress every HTML response** (see §3.7) — so it also defeats your `gzip_static`.

**Where:** **Speed → Optimization → Content Optimization → Rocket Loader** → toggle **Off**. ✅ (Also reachable via the dashboard search box.)

**Correct value: OFF.** Do not use `data-cfasync="false"` as the fix. It works (and note the documented quirks: the attribute must appear **before** `src`, it can't be added from JavaScript, and every dependency needs it too ✅), but Vite generates your script tags — you'd be patching build output on every release. Just turn the feature off zone-wide.

### 3.3 🟡 Auto Minify — deprecated, but check it anyway

**Status (✅ VERIFIED):** Auto Minify was **deprecated on 2024-08-05**. Cloudflare's current documentation for it is a page titled ["Turn off Auto Minify via API"](https://developers.cloudflare.com/speed/optimization/content/troubleshooting/disable-auto-minify/), which exists specifically for zones *"still using deprecated features for Auto Minify."* The dashboard toggle is gone from new zones; the docs offer **only** an API method to check and disable it, which strongly implies there is no UI left. ⚠️ **PARTIAL** — the docs do not explicitly say "removed from the dashboard on date X," and they do not confirm whether it is still *executing* for zones that had it on. Given the zone may be old, **check it**:

```powershell
curl.exe -sS "https://api.cloudflare.com/client/v4/zones/<ZONE_ID>/settings/minify" `
  -H "Authorization: Bearer <API_TOKEN>"
```

If any of `css`, `html`, `js` reads `"on"`:

```powershell
curl.exe -sS -X PATCH "https://api.cloudflare.com/client/v4/zones/<ZONE_ID>/settings/minify" `
  -H "Authorization: Bearer <API_TOKEN>" `
  -H "Content-Type: application/json" `
  --data '{"value":{"css":"off","html":"off","js":"off"}}'
```

The API token needs **Zone → Zone Settings → Edit**. ✅

**Why you'd care if it were on:** Vite already minifies. Re-minifying an already-minified ES module bundle at the edge risks mangling it, and JS minification without full parse fidelity has historically broken template literals and regex literals. HTML minification can strip whitespace inside `<pre>`. And — critically — it would be another content-altering feature forcing decompress/recompress. **Correct value: all three off.**

### 3.4 🔴 Edge caching of `/sw.js` and `/index.html` — add an explicit Cache Rule

**What Cloudflare does by default (✅ VERIFIED, [Default Cache Behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/)):**

- Cloudflare caches by **file extension**. The default list is:
  `7Z, AVI, AVIF, APK, BIN, BMP, BZ2, CLASS, CSS, CSV, DOC, DOCX, DMG, EJS, EOT, EPS, EXE, FLAC, GIF, GZ, ICO, ISO, JAR, JPG, JPEG, JS, MID, MIDI, MKV, MP3, MP4, OGG, OTF, PDF, PICT, PLS, PNG, PPT, PPTX, PS, RAR, SVG, SVGZ, SWF, TAR, TIF, TIFF, TTF, WEBM, WEBP, WOFF, WOFF2, XLS, XLSX, ZIP, ZST` ✅
- **`JS` is on that list.** So `/sw.js` is a caching candidate by extension.
- *"The Cloudflare CDN does not cache HTML or JSON by default."* ✅ So `/` and `/index.html` are `DYNAMIC`.
- **`.webmanifest` is not on the list** → `/app.webmanifest` is `DYNAMIC` by default. ✅
- **However**, Cloudflare does not cache when *"the `Cache-Control` header is set to `private`, `no-store`, `no-cache`, or `max-age=0`"* ✅ — and **Free, Pro and Business zones have Origin Cache Control enabled by default** ✅. So your `no-cache` on `/sw.js` should already produce `cf-cache-status: BYPASS`.

**So why add a rule?** Because "should already" is doing a lot of work, and because a Cache Rule with **Browser TTL = Respect origin** is the only *per-path* protection against the zone-level Browser Cache TTL from §3.1. Belt and braces on the one mechanism you cannot afford to lose.

**Create the rule:** Dashboard → **Caching → Cache Rules** → **Create rule**. ✅

- **Rule name:** `PWA control files - never cache, respect origin headers`
- **When incoming requests match:** *Custom filter expression* → switch to the **Edit expression** text view and paste:

```
(http.request.uri.path in {"/" "/index.html" "/sw.js" "/app.webmanifest" "/registerSW.js" "/manifest.webmanifest" "/workbox-sw.js"})
```

> Adjust the list to your actual filenames. The `in {…}` set form uses **space-separated**, double-quoted values — not commas. It uses only `eq`-class matching, so it works on **Free** (regex `matches` is Business+). Include `"/"` — this is the one everyone forgets: the iPad's home-screen icon opens `https://arcade.example.com/`, whose `http.request.uri.path` is `"/"`, **not** `"/index.html"`. A rule that only lists `/index.html` protects a URL your child never visits.

- **Then → Cache eligibility:** **`Eligible for cache`**

  > Counter-intuitive, but deliberate. If you pick **Bypass cache**, the dashboard hides the TTL controls and you lose the ability to set Browser TTL in this rule ✅. Choosing *Eligible for cache* and then respecting the origin gets you **both** outcomes, because your origin's `no-cache` makes the edge decline to store it anyway.

- **Edge TTL:** **`Use cache-control header if present, bypass cache if not`** (API: `respect_origin`) ✅
- **Browser TTL:** **`Respect origin`** (API: `respect_origin`) ✅ ← **this is the line that saves you**
- **Place at:** First

**Optional second rule** — makes the hashed assets explicit and protects `max-age=31536000` from a future Browser Cache TTL misconfiguration:

- **Name:** `Hashed assets - long cache, respect origin`
- **Expression:** `(starts_with(http.request.uri.path, "/assets/"))`
- **Cache eligibility:** `Eligible for cache`; **Edge TTL:** `Use cache-control header if present, bypass cache if not`; **Browser TTL:** `Respect origin`

**Now go look for the thing that will silently undo all of this:** Dashboard → **Rules → Page Rules**. If there is a legacy rule with **Cache Level: Cache Everything** matching `arcade.example.com/*` or `*example.com/*`, **delete it or scope it away from this hostname.** A `Cache Everything` page rule makes Cloudflare cache your HTML *and* frequently ignores origin cache headers, which will serve a months-old `index.html` referencing deleted asset hashes. Page Rules are legacy and are being migrated to Cache Rules; if you have any, migrate them.

**Advanced, optional (✅ VERIFIED, and new — released March 2026):** [**Cache Response Rules**](https://developers.cloudflare.com/cache/how-to/cache-response-rules/) run in the `http_response_cache_settings` phase, are available on **all plans** (10–25 rules on Free/Pro), and can *"modify `Cache-Control` directives sent by your origin"* and strip `ETag`/`Set-Cookie`/`Last-Modified`. They apply to cached **and non-cached** responses. If after all the above you still see a rewritten `Cache-Control` on `/sw.js`, this is your hammer: a Cache Response Rule that forces `Cache-Control: no-cache, must-revalidate` on those paths. Configured under **Caching → Cache Rules**. Don't reach for it first — it's a workaround for a misconfiguration you should find and fix.

### 3.5 🔴 Bot Fight Mode — turn OFF. This is the second most dangerous setting.

**What it does (✅ VERIFIED, [Get started with Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)):** it identifies bot-like traffic and *"issues computationally expensive challenges that force the requesting client to perform CPU-intensive calculations."*

**Every documented caveat lands on you:**

1. ✅ *"You cannot exclude traffic using WAF custom rules or Page Rules"* — Bot Fight Mode operates **outside the Ruleset Engine**, so **Skip, Bypass, and Allow actions have no effect.** There is no allowlist. You cannot exempt your own house. It is on or off.
2. ✅ It *"may challenge API or mobile app traffic."* Your service worker's `fetch()` calls for `.glb` models, textures, and audio are exactly the shape of traffic ("many rapid subresource requests, no fresh HTML navigation") that heuristic bot scoring dislikes.
3. ✅ **JavaScript Detections is automatically enabled and cannot be disabled** for Bot Fight Mode users. It **injects a script into HTML responses** pointing at `/cdn-cgi/challenge-platform/…` ✅.

**Answering your specific question — does it risk challenging a service worker's `fetch`? Yes, and the failure is uniquely nasty for you** (🧠 RECALLED reasoning on top of ✅ verified mechanics):

- A challenge response is an **HTML page with a `200` or `403` status**, not the asset. Your service worker's install/precache step will receive that HTML page where it expected `model.glb`. Depending on your SW code it either (a) throws and the whole install fails — **the app never goes offline-capable**, or (b) **caches the challenge HTML under the asset's URL**, permanently, in Cache Storage. Option (b) is catastrophic: the child now has a Cache Storage entry that will serve an invisible Cloudflare challenge page as a 3D model on every offline launch, forever, until someone manually deletes site data on the iPad.
- The challenge flow depends on issuing a **`cf_clearance` cookie**, and ✅ *"Cloudflare needs at least one HTML request before injecting JavaScript Detection and issuing the `cf_clearance` cookie."* On a **cold offline-first launch in standalone mode**, the SW may serve `index.html` straight from Cache Storage and never make an HTML network request at all — so the clearance cookie is never obtained, and every subsequent asset fetch stays unclear.
- The injected `/cdn-cgi/challenge-platform/…` script gets baked into the **precached `index.html`**. When the tablet is offline, that script `src` 404s (or the SW serves a fallback), producing console noise and, with a strict CSP, hard errors.

**Where:** **Security → Settings** → filter by **Bot traffic** → **Bot Fight Mode** → **Off**. ✅ (Older dashboard: **Security → Bots → Configure Bot Fight Mode**.)

**Correct value: OFF.** No exceptions. There is no configuration of Bot Fight Mode that is safe for an offline-first PWA, because it cannot be scoped.

**Related, also check:** **Browser Integrity Check** is **enabled by default** and *"challenges visitors without a user agent or with a non-standard user agent"* ✅. An iPad Safari service worker sends a completely normal Safari UA, so BIC is very likely fine — ⚠️ the docs do not address service workers explicitly. **Leave it ON** (it's cheap protection), but if §5's curl shows a `cf-mitigated` header on asset requests, turn it off (**Security → Settings**) as your first diagnostic step.

**Security Level:** ✅ VERIFIED that *"users will no longer be able to set Security level via the Cloudflare dashboard"* — in the new dashboard it is fixed at "Always protected" and only the API/Terraform can change it (it now effectively just toggles Under Attack mode). **Never turn on "I'm Under Attack" mode** — it interstitials every visitor with a JS challenge, which is instant death for a service worker and for a child who cannot read.

### 3.6 🔴 Email Obfuscation — turn OFF. 🟡 Mirage / Polish — check.

**Email Address Obfuscation (✅ VERIFIED, [docs](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/)):**
- *"Cloudflare enables email address obfuscation **automatically when you sign up**."* It is **on by default** and you almost certainly have it on right now.
- It **rewrites your HTML** (replacing email-looking strings with obfuscated markup) and **injects a script**, `email-decode.min.js`, from `/cdn-cgi/scripts/…`. ✅

**Why it breaks you:** two ways. (1) It **modifies your `index.html`**, which is the file your service worker precaches and hashes. Injected content that varies can defeat build-hash-based staleness checks and, more importantly, bakes a `/cdn-cgi/scripts/…` script reference into the offline copy that 404s when the iPad is on a plane. (2) It is a **content-altering feature**, so Cloudflare must decompress and recompress every HTML response (§3.7). Your app has no email addresses in it; you are paying both costs for zero benefit.

**Where:** **Security → Settings** → **Email Address Obfuscation** → **Off**. ✅ (Older dashboard: **Scrape Shield → Email Address Obfuscation**.) **Correct value: OFF.**

**Polish (✅ VERIFIED):** *"Polish strips metadata from images and reduces image size through lossy or lossless compression."* It is **Pro / Business / Enterprise only — not available on Free** ✅. If you're on Free, this section is moot; skip it.

If you *are* on Pro+: ⚠️ the docs I fetched do not state whether Polish's WebP conversion changes the `Content-Type` of PWA icons or touches SVG. 🧠 RECALLED: Polish's "WebP" mode serves WebP to browsers that advertise support, varying on `Accept`. **The risk for you is specific and real:** iOS reads your `app.webmanifest` icons and expects PNG. A precached icon whose bytes and `Content-Type` differ from what the manifest declares is a classic cause of the **white-square home screen icon**. **Recommended value: `Off`, or `Lossless` at most — do not enable WebP conversion.** Location: **Speed → Optimization → Image Optimization → Polish**. Your icons are a handful of KB; there is nothing to gain.

**Mirage (Pro+):** rewrites `<img>` tags in your HTML to lazy-load placeholders. A Three.js app loads textures through `TextureLoader`/`fetch`, not `<img>` tags, so it mostly won't fire — but it is another **HTML rewriter** and another decompress/recompress trigger. **Off.** Same dashboard area.

### 3.7 🟡 Brotli / compression vs. your `gzip_static` — mostly fine, with one real trap

**How it actually works (✅ VERIFIED, [Content compression](https://developers.cloudflare.com/speed/optimization/content/compression/)):**

- Cloudflare sends **`accept-encoding: br, gzip`** to your origin on **all plans**. ✅ So nginx's `gzip_static` will match and serve your pre-compressed `.gz` sibling with `Content-Encoding: gzip`. Good — your build-time compression is being used.
- Cloudflare *"accepts Brotli or Gzip responses from your origin and will **pass them through to visitors**"* when three conditions hold: the `content-encoding` header is present, the visitor's browser supports that algorithm, and **no content-altering features are enabled**. ✅ iOS Safari sends `Accept-Encoding: gzip, deflate, br`, so gzip passthrough works.

**Is there a double-compression risk? No.** nginx's `gzip` module will not re-compress a response that already has `Content-Encoding` set, and Cloudflare passes through rather than stacking. You will not see `Content-Encoding: gzip, br`.

**Is there a `Content-Encoding` mismatch risk? Yes — here is the actual trap:**

✅ Cloudflare **must decompress and recompress** the response when any of these are enabled: **Automatic HTTPS Rewrites, Cloudflare Fonts, Email Address Obfuscation, Polish, Rocket Loader, JavaScript Detections, RUM (Web Analytics auto-injection), and Replace Insecure JS Libraries.** When that happens, your carefully-built `.gz` files are thrown away and re-compressed with **Cloudflare's default Brotli level 4 or Gzip level 8** ✅ — meaning larger files than your build produced, plus edge CPU latency, plus the HTML rewriting you didn't want.

**Notice that this list is almost exactly the list of features I've told you to turn off.** Turning them off is not just a correctness fix — it's what makes your `gzip_static` actually pay off. This is the single most useful thing I found in the docs.

**Actions:**
1. Turn off everything in §3.2, §3.6, and §3.5. That alone restores clean passthrough.
2. **Do not** add `Cache-Control: no-transform` to `/assets/*` unless you have a reason. ✅ It is documented to stop Cloudflare altering compression and to preserve `Content-Length` — but it also stops Cloudflare from converting gzip→Brotli for browsers that would prefer Brotli. Since you ship `.gz` and Safari accepts gzip, passthrough is already what you want. Reach for `no-transform` only if §5's curl shows your bodies being re-encoded.
3. **Do** consider adding `no-transform` to the `Cache-Control` on **`/index.html` only** — as a defence-in-depth signal against HTML rewriting. ⚠️ Cloudflare documents `no-transform` for **compression**; whether it suppresses Rocket Loader / Email Obfuscation injection is **not documented** and I would not rely on it. Turn the features off; treat `no-transform` as a seatbelt, not a brake.
4. There is no Brotli on/off toggle to hunt for any more — ✅ the current docs describe **Compression Rules** (available on all plans; **Rules → Compression Rules**) rather than a legacy zone toggle. You do not need a Compression Rule. Leave it alone.

### 3.8 🟢 / 🟡 Everything else that touches HTML, scripts, or caching

| Feature | Verdict | What it does & why | Where |
|---|---|---|---|
| **Speed Brain** | 🟢 **Leave on** (harmless), or off for tidiness | ✅ **Enabled by default on all plans** (Free/Pro/Business/Ent). Uses the **Speculation Rules API** to prefetch likely next navigations. ✅ Requires **Chromium 121+** — **iOS Safari does not support it**, so it is a complete no-op for your only device. ✅ It also never reaches your origin (serves only from Cloudflare cache). No HTML injection of consequence. | Speed → Optimization → Content Optimization |
| **Automatic HTTPS Rewrites** | 🔴 **Off** | Rewrites `http://` URLs inside your HTML to `https://`. ✅ Confirmed as a **content-altering feature** that forces decompress/recompress. Vite emits root-relative URLs (`/assets/…`); there is nothing for it to rewrite. Pure cost. | SSL/TLS → Edge Certificates |
| **Always Use HTTPS** | 🟢 **ON** | 301s `http://` → `https://`. You need this: **service workers require a secure context.** A child tapping a bookmarked `http://` link would otherwise get a non-secure origin where `navigator.serviceWorker` is `undefined`. This one is a redirect, not a rewrite — it does not touch your HTML. | SSL/TLS → Edge Certificates |
| **SSL/TLS encryption mode** | 🟢 **Full** | With a tunnel, cloudflared connects to Cloudflare over its own authenticated tunnel, so this setting is largely bypassed for tunnel traffic. Set **Full** (not Flexible) to avoid redirect loops if anything ever reaches the zone by another path. Do **not** set Full (Strict) expecting it to apply to the tunnel; it doesn't. 🧠 RECALLED. | SSL/TLS → Overview |
| **Cloudflare Fonts** | 🔴 **Off** | Rewrites Google Fonts references in HTML and self-hosts them. ✅ Content-altering. You self-host (or use none). Off. | Speed → Optimization → Content Optimization |
| **Replace Insecure JS Libraries** | 🔴 **Off** | Rewrites `polyfill.io` (and similar) script `src`s to Cloudflare's mirror. ✅ Content-altering. You bundle everything. Off. | Speed → Optimization → Content Optimization |
| **Web Analytics / RUM auto-injection** | 🔴 **Off** | ✅ Confirmed content-altering — injects a beacon script into your HTML. That script gets **precached into the offline `index.html`** and will attempt a network beacon on every offline launch. Do not enable "automatic setup" for this hostname. | Analytics → Web Analytics |
| **Early Hints** | 🟡 Neutral — leave default | Emits `103 Early Hints` for cached resources. Low risk, and irrelevant on a service-worker-served cold start (the SW answers from Cache Storage before the network is consulted). No action needed. | Speed → Optimization → Content Optimization |
| **HTTP/3 (QUIC), 0-RTT** | 🟢 Leave default | Transport-level, does not touch bodies or headers. Safe. | Network |
| **Configuration Rules** | 🟡 Tool, not a hazard | ✅ Lets you override zone settings (including Rocket Loader, Email Obfuscation, Automatic HTTPS Rewrites) **per URL pattern**. Useful if you host other things on the zone that legitimately want Rocket Loader — scope it *away* from `arcade.example.com` rather than turning it off zone-wide. Location: **Rules → Configuration Rules**. | Rules → Configuration Rules |
| **Tiered Cache / Cache Reserve** | 🟢 Leave off | No benefit for one household. Cache Reserve costs money. | Caching |

---

## 4. Cloudflare Access / Zero Trust — **do not put it in front of this**

### 4.1 Why an interactive auth gate is fundamentally incompatible

Access is a **reverse-proxy auth gate that returns HTML redirects to unauthenticated requests**. Every property of that sentence is fatal here.

**1. Cold launch in standalone mode.** The home-screen icon opens `https://arcade.example.com/` in a **standalone web-app window with no address bar, no tabs, no back button, and no reload gesture**. When the `CF_Authorization` cookie is missing or stale, Access answers that navigation with a redirect into the login flow. Your pre-literate child is now looking at a Cloudflare login screen — or, worse, an identity-provider screen — inside a chrome-less window with **no way to navigate anywhere**, and no way to tell you what happened beyond "the game is broken."

**2. Cookie lifetime guarantees failure on a schedule.** ✅ VERIFIED: the `CF_Authorization` cookie **defaults to a 24-hour session**. Even at the longest configurable durations, iOS's **Intelligent Tracking Prevention** aggressively evicts cookies for sites not visited in ~7 days, and standalone web-app storage is periodically reclaimed under storage pressure. So this is not "might break" — it is a **guaranteed recurring outage** on a device that sits in a drawer between weekends. Every re-auth requires a literate adult with the iPad in hand.

**3. The service worker gets login pages where it expects assets.** This is the part that turns a temporary inconvenience into permanent corruption. When the SW runs its update check or a runtime `fetch()` for a `.glb`, and the session has expired, Access responds with a **302 to an HTML login page**. The SW's `fetch()` sees a `200 OK` with `Content-Type: text/html`. Depending on your caching strategy it will either throw (install fails, offline capability lost) or **write the login page into Cache Storage under the model's URL** — a poisoned cache entry that survives reboots and persists until someone clears website data.

This is a well-documented real-world failure, not theory. The Cloudflare community and Home Assistant ecosystem have the same report: *"When the PWA service worker tries to check for a new version on the origin server and the user's session is expired, the request gets redirected to the Cloudflare login page and gets blocked by the CORS policy"*; and the CF login URL **cannot be reconstructed by the app** because *"Cloudflare generates a per-request signed URL."* There are whole GitHub projects that exist solely to work around this. ✅ (community-sourced but consistent and numerous)

**4. The SW makes recovery impossible.** The cruel irony: an offline-first SW is *designed* to keep serving the cached shell without hitting the network. So the tab never reaches the network, never gets the redirect, and never shows the login page. The app appears to work while every asset fetch silently fails. **Symptom: the arcade opens, the menu appears, and tapping a game does nothing.**

### 4.2 The options that *actually* exist, honestly assessed

| Option | Works with an offline PWA? | Verdict |
|---|---|---|
| **Access + IdP login (Google / One-time PIN)** | ❌ No | Everything in §4.1. Ruled out. |
| **Access + Service Token** | ❌ **No — architecturally impossible** | ✅ VERIFIED: service tokens authenticate via the **`CF-Access-Client-Id` and `CF-Access-Client-Secret` request headers**, and the policy action must be **Service Auth** *"otherwise Access will prompt for an identity provider login."* A browser **cannot attach custom headers to a top-level navigation request** — there is no API for it. Your SW could add them to `fetch()` calls it controls, but the very first request (the navigation that loads `index.html`, and the browser's own `sw.js` update fetch) is made by the browser, not your code. It will always be unauthenticated. Service tokens are for machine-to-machine. Ruled out. |
| **Access + Bypass policy** | ⚠️ Works, but is pointless | ✅ VERIFIED: *"The Bypass action disables Access enforcement for specific traffic"* and *"does not enforce any Access security controls and requests are not logged."* Applying Bypass to the whole app = no protection **and** no audit trail. You've added a moving part for nothing. |
| **mTLS / client certificate** | ✅ **Yes — the only auth that genuinely works** | This is the interesting one and worth knowing about. mTLS authenticates at the **TLS handshake**, before HTTP. There is **no redirect, no HTML login page, no cookie, and no expiry mid-session** — so the service worker's `fetch()` either succeeds normally or fails at the connection layer. It cannot poison the cache with a login page. **But:** you must install a client-certificate configuration profile on the iPad, iOS will sometimes prompt "select a certificate" (unreadable to a 3-year-old), certificate expiry becomes a hard cliff, and Access mTLS setup is genuinely fiddly. 🧠 RECALLED on the iOS prompt behaviour. **High friction, correct behaviour.** Only if you truly need a gate. |
| **WAF custom rule — block by country** | ⚠️ Partially | Free plan includes a small number of WAF custom rules. **Use `Block`, never `Managed Challenge` or `JS Challenge`** — a challenge on a subresource fetch returns HTML to your SW and you're back to §4.1's cache poisoning. Downside: the iPad breaks the moment you take it on holiday. |
| **IP Access Rules — allow home IP only** | ❌ Not for this | Your home IP is dynamic (silent breakage on every ISP lease change), and the iPad on cellular or a friend's WiFi is locked out. This is the worst of both worlds. |
| **No auth + obscure hostname** | ✅ **Recommended** | See below. |

### 4.3 Recommendation for a home arcade: **no authentication**

**Reasoning, stated plainly so you can disagree with it knowingly:**

- **You are serving read-only static files.** There are no user accounts, no personal data, no upload endpoints, no database, no API, no admin panel, no secrets. The entire attack surface is "someone can play your children's games and consume a few MB of Cloudflare's bandwidth."
- **The origin is already unreachable except through the tunnel.** There is no inbound port forwarding and no listening socket on the host. The blast radius of the public hostname is exactly one nginx serving one directory, running unprivileged, ideally `read_only: true`.
- **Adding an auth gate to protect nothing, at the cost of guaranteed recurring outages that only you can fix, is a bad trade.** The failure mode you're optimising against ("stale build on the tablet") and the failure mode Access introduces ("app dead until Dad logs in") are the *same class of problem*, and Access makes it strictly more likely.

**Do this instead — real hardening that costs nothing and breaks nothing:**

1. **Use a non-obvious hostname.** `k7m2-playroom.example.com`, not `arcade.example.com`. Not security, but it removes you from casual subdomain enumeration and from most opportunistic scanning.
2. **Keep the origin container `read_only: true` with `no-new-privileges`** (as in the compose above). If nginx were ever compromised, there is nothing to write to and nothing to escalate into.
3. **Do not put a `CNAME` for it in any public list**, and consider leaving the DNS record's "proxied" orange cloud on (mandatory for tunnels anyway) so the origin IP is never exposed.
4. **Block `/healthz` at the edge** if you like tidiness — a Cache Rule or WAF rule on `http.request.uri.path eq "/healthz"` with action Block. It's an information leak of approximately zero value, but it also has no reason to be public. (The Docker healthcheck hits it over loopback inside the container, so blocking it at the edge doesn't affect the healthcheck.)
5. **Keep Bot Fight Mode off** (§3.5) and let Cloudflare's baseline DDoS protection — which is always on and does not challenge legitimate browsers — do its job.

**If you genuinely want a gate anyway**, the ranked answer is: **mTLS** (works, high friction) > **WAF country Block rule** (partial, travel-hostile) > **nothing else**. Do not use Access with an IdP.

---

## 5. Verification checklist

Run these against the **public hostname**, from your Windows machine, after every Cloudflare settings change and after every deploy. These prove your headers survived the edge.

> **`curl.exe`, not `curl`.** In PowerShell, bare `curl` is an alias for `Invoke-WebRequest`, which has completely different flags and will not do what you want.

### 5.1 A reusable one-liner

```powershell
function Check-Hdr($u) {
  curl.exe -sS -o NUL -D - `
    -H "User-Agent: Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" `
    -H "Accept-Encoding: gzip, deflate, br" `
    $u | Select-String -Pattern 'HTTP/|^cache-control|^cf-cache-status|^cf-ray|^cf-mitigated|^content-type|^content-encoding|^service-worker-allowed|^age|^vary|^expires|^etag|^last-modified'
}
```

Then:

```powershell
Check-Hdr "https://arcade.example.com/"
Check-Hdr "https://arcade.example.com/index.html"
Check-Hdr "https://arcade.example.com/sw.js"
Check-Hdr "https://arcade.example.com/app.webmanifest"
Check-Hdr "https://arcade.example.com/assets/index-abc12345.js"   # use a real hashed filename
Check-Hdr "https://arcade.example.com/icons/icon-512.png"          # use your real icon path
```

Use the **iPad user agent** deliberately — some edge behaviour (and Polish/WebP) varies by UA and `Accept`. Test as the device that matters.

> Note: `-D -` with `-o NUL` performs a real `GET` and discards the body. Prefer this over `-I` (HEAD) — Cloudflare's cache status and compression behaviour on HEAD can differ from GET.

### 5.2 Expected values, per file class

#### A. `/` and `/index.html`

| Header | ✅ Correct | ❌ Wrong — and what it means |
|---|---|---|
| `HTTP/2 200` | yes | `301`/`302` → Always Use HTTPS loop, or an Access redirect. `403` → WAF/bot rule. |
| `content-type` | `text/html` (charset optional) | anything else → nginx config problem |
| `cache-control` | `no-cache, must-revalidate` | **`max-age=14400`** → 🔴 **Browser Cache TTL is overriding you. §3.1 is not fixed.** `public, max-age=…` → a Cache Rule or Page Rule is wrong. |
| `cf-cache-status` | `DYNAMIC` or `BYPASS` | **`HIT`** → 🔴 an over-broad "Cache Everything" rule is caching your HTML. This will serve an old `index.html` pointing at deleted asset hashes → **white screen**. Find and delete that rule. |
| `age` | **absent** | present → it came from edge cache. See above. |
| `cf-mitigated` | **absent** | present (e.g. `challenge`) → 🔴 Bot Fight Mode / WAF is challenging you. §3.5. |
| `content-encoding` | `gzip` (or `br`) | absent on a 30 KB HTML → compression isn't reaching the browser; check §3.7. |

#### B. `/sw.js` — **the one that matters most**

| Header | ✅ Correct | ❌ Wrong |
|---|---|---|
| `content-type` | `text/javascript` (nginx ≥ 1.21.4) or `application/javascript` — both are valid for a SW | `text/plain`, `application/octet-stream` → Safari **refuses to register the worker**. App never goes offline. |
| `cache-control` | `no-cache, must-revalidate` | **`max-age=14400`** → 🔴🔴 **This is THE failure. Your update mechanism is dead.** Go do §3.1 now. Any non-zero `max-age` here is a stale-worker time bomb. |
| `cf-cache-status` | `BYPASS` (or `DYNAMIC` with the Cache Rule) | **`HIT`** → 🔴 the edge is caching your service worker. Every household on that Cloudflare PoP gets your old SW. |
| `service-worker-allowed` | **`/`** — must be present | **absent** → 🔴 the header was lost. Registration with a root scope from a non-root path will fail. Confirms whether something between nginx and the browser is stripping headers. |
| `age` | absent | present → edge-cached. Bad. |

#### C. `/app.webmanifest`

| Header | ✅ Correct | ❌ Wrong |
|---|---|---|
| `content-type` | **`application/manifest+json`** | `text/plain`, `application/octet-stream`, `application/json` → 🔴 iOS may ignore the manifest. **Symptom: white-square home screen icon and/or the app opens in Safari with browser chrome instead of standalone.** |
| `cache-control` | `no-cache` | any `max-age` > 0 → icon/name changes won't reach the device |
| `cf-cache-status` | `DYNAMIC` or `BYPASS` | `HIT` → check your Cache Rule list |

#### D. `/assets/index-<hash>.js` (and `.css`)

| Header | ✅ Correct | ❌ Wrong |
|---|---|---|
| `content-type` | `text/javascript` / `text/css` | `text/plain` → **ES module load fails with a strict-MIME error. White screen.** |
| `cache-control` | `public, max-age=31536000, immutable` | `max-age=14400` → Browser Cache TTL is *also* clobbering downward. Not fatal (hashed filenames make it self-correcting) but it means §3.1 is unfixed, which *is* fatal for `sw.js`. |
| `cf-cache-status` | `MISS` on the first request, **`HIT`** on the second | always `MISS`/`DYNAMIC` → the edge isn't caching your immutable assets. Check for an over-broad Bypass Cache rule. |
| `age` | present and **increasing** on repeat calls | — |
| `content-encoding` | `gzip` or `br` | absent → your `gzip_static` isn't reaching the browser (§3.7) |

Run D **twice** — the `MISS` → `HIT` transition is the proof that edge caching works.

### 5.3 The two highest-value one-off checks

**(1) Is anything injecting script into your HTML?** This single command catches Rocket Loader, Email Obfuscation, Bot Fight Mode's JS Detections, RUM, and Replace Insecure JS Libraries in one shot:

```powershell
curl.exe -sS --compressed "https://arcade.example.com/" | Select-String -Pattern "cdn-cgi"
```

**Expected output: nothing at all.** Any match — `/cdn-cgi/scripts/…/email-decode.min.js`, `/cdn-cgi/challenge-platform/…`, `/cdn-cgi/scripts/…/rocket-loader…`, `/cdn-cgi/rum` — means Cloudflare is rewriting the HTML your service worker is about to precache. Go back to §3 and find which feature is still on.

**(2) Does the edge match the origin?** Compare what nginx produces with what the world receives. Run a throwaway curl container on the same Docker network:

```powershell
docker run --rm --network arcade_edge curlimages/curl:latest `
  -sS -o /dev/null -D - http://arcade:8080/sw.js
```

(Use `-p arcade` / your actual network name — `docker network ls` will show it, typically `arcade_edge`.) Diff that `cache-control` against §5.2B. **If the origin says `no-cache, must-revalidate` and the edge says `max-age=14400`, you have isolated the fault to Cloudflare with certainty** and you know it's §3.1. This is the single most useful diagnostic in this document.

### 5.4 Post-deploy ritual

1. Deploy the new build.
2. **Caching → Configuration → Purge Everything.** (Purges the *edge*. ✅ Note the docs are explicit: *"Purging Cloudflare's cache does not affect assets stored by a visitor's browser."* This is exactly why §3.1 matters — purge cannot rescue you from a bad browser TTL.)
3. Re-run §5.1 for all six URLs.
4. Re-run §5.3(1).
5. On the iPad: open the app, background it, reopen it. The new build should appear within one or two launches. If it doesn't, the answer is in §5.2B.

---

## 6. Troubleshooting table

| Symptom (what you see) | Likely cause | Fix |
|---|---|---|
| **White screen**, nothing renders, iPad shows only background | Something rewrote or reordered your ES modules; or `/assets/*.js` is being served with the wrong `Content-Type` so Safari's strict MIME check refuses the module | Turn **Rocket Loader** off (§3.2). Run §5.2D and confirm `content-type: text/javascript`. Run §5.3(1) — if `cdn-cgi` appears in your HTML, a rewriter is on. |
| **White screen after a deploy, but it worked yesterday** | `index.html` is being edge-cached and still references deleted asset hashes | Run §5.2A. If `cf-cache-status: HIT` on `/`, delete the "Cache Everything" Page Rule and add the §3.4 Cache Rule. Then Purge Everything. |
| **You deployed a fix days ago and the iPad still runs the old version** | 🔴 The classic. `sw.js` is being served with a browser `max-age`, so Safari never re-fetches it and the SW update check never fires | Run §5.2B. If `cache-control` shows any `max-age > 0`, set **Browser Cache TTL → Respect Existing Headers** (§3.1) and add the Cache Rule (§3.4). Then on the iPad: Settings → Safari → Advanced → Website Data → delete the site, and re-add to home screen **once** to break out of the pinned state. |
| **Home screen icon is a white/grey square**, or the app name is wrong | The manifest isn't being read: wrong `Content-Type` on `/app.webmanifest`, or the icon PNG was transformed | Run §5.2C — must be `application/manifest+json`. If on Pro+, set **Polish → Off** (§3.6). Remove from home screen, hard-reload in Safari, re-add. iOS caches the icon aggressively; the re-add is required. |
| **Icon looks right but tapping it opens Safari with an address bar**, not full-screen | The manifest didn't load (so `display: standalone` was never applied), or `apple-mobile-web-app-capable` is missing from `index.html` | Same as above — fix the manifest `Content-Type` first, it's the usual culprit. Then verify the meta tag is in your built `index.html` (`curl.exe -sS --compressed https://… \| Select-String "apple-mobile-web-app"`). |
| **Offline launch fails** — app opens to a blank page or a Safari error when the iPad has no network | The service worker never installed, or its precache is incomplete/poisoned | Three checks, in order: (1) Is `service-worker-allowed: /` present on `/sw.js`? (§5.2B). (2) Is Rocket Loader off? It can prevent `register()` from ever running (§3.2). (3) Is **Bot Fight Mode** off? It can have written challenge HTML into Cache Storage under asset URLs (§3.5) — if so, you must clear website data on the iPad to purge the poisoned entries. |
| **App loads, menu appears, tapping a game does nothing** | Individual asset fetches are being blocked or challenged while the cached shell still renders | Look for `cf-mitigated` in §5.1 output. Turn off **Bot Fight Mode**; if it persists, temporarily turn off **Browser Integrity Check**. Also check **Security → Events** in the dashboard for blocked requests from your home IP. |
| **502 Bad Gateway** from the tunnel | cloudflared is up but can't reach the arcade container | (1) `docker compose ps` — is `arcade` running and **healthy**? (2) `docker compose logs cloudflared` — look for `dial tcp: lookup arcade`. (3) If the log says the hostname can't be resolved, cloudflared is not on the same Docker network as the arcade — see §1.4, especially the `network_mode: host` trap. (4) Confirm the ingress says `http://arcade:8080` (dashboard form: `arcade:8080`, no scheme) and matches the **service name in compose**, not a guessed name. |
| **502 immediately after `docker compose up`, resolves after a minute** | cloudflared connected before nginx was ready | Add the `healthcheck` + `depends_on: condition: service_healthy` from §1.2. |
| **1033 / "Argo Tunnel error"** | No cloudflared connector is registered for that hostname | `docker compose logs cloudflared`. Check the token is still valid and that you haven't deleted/recreated the tunnel in the dashboard without updating `TUNNEL_TOKEN`. If you have two connectors (an old standalone one *and* the new sidecar) both claiming the hostname, remove the hostname from the old one. |
| **Tunnel is flaky — drops and reconnects every few minutes** | Your router or ISP is interfering with QUIC (UDP port 7844) | Set `TUNNEL_TRANSPORT_PROTOCOL: http2` in the compose environment (§1.2) and restart. ✅ documented parameter. |
| **You changed `config.yml` and nothing happened** | You have a **dashboard-managed** tunnel; it ignores the local `ingress:` block | Edit the Public Hostname in Zero Trust → Networks → Tunnels instead. Or migrate to a locally-managed tunnel (§1.3). See §1.3's note. |
| **Console errors about `/cdn-cgi/…` failing to load, only when offline** | An edge feature injected a script reference into the `index.html` that your SW precached | Run §5.3(1). Turn off whichever feature is responsible (§3.2, §3.5, §3.6). Redeploy, purge, and let the SW update — the poisoned `index.html` will be replaced on the next successful update. |
| **Everything works on your laptop, breaks only on the iPad** | Almost always the manifest `Content-Type`, or a challenge, or ITP evicting storage | Re-run §5.1 **with the iPad user agent** (the function in §5.1 already does this). Then use Safari's Web Inspector over USB against the iPad — Develop menu on the Mac, or `about:debug`-equivalents. This is the only way to see the SW's real state. |

---

## 7. Summary of exact values to set

| Setting | Location | Value |
|---|---|---|
| **Browser Cache TTL** | Caching → Configuration | **Respect Existing Headers** 🔴 |
| Cache Rule: PWA control files | Caching → Cache Rules | `Eligible for cache` + Edge TTL `respect origin` + Browser TTL `Respect origin` 🔴 |
| Legacy "Cache Everything" Page Rule | Rules → Page Rules | **Delete it** 🔴 |
| Rocket Loader | Speed → Optimization → Content Optimization | **Off** 🔴 |
| Bot Fight Mode | Security → Settings (Bot traffic) | **Off** 🔴 |
| Email Address Obfuscation | Security → Settings | **Off** 🔴 |
| Automatic HTTPS Rewrites | SSL/TLS → Edge Certificates | **Off** |
| Cloudflare Fonts | Speed → Optimization → Content Optimization | **Off** |
| Replace Insecure JS Libraries | Speed → Optimization → Content Optimization | **Off** |
| Auto Minify (css/html/js) | API only — deprecated 2024-08-05 | **All `off`** |
| Polish (Pro+ only) | Speed → Optimization → Image Optimization | **Off** |
| Mirage (Pro+ only) | Speed → Optimization → Image Optimization | **Off** |
| Web Analytics auto-injection | Analytics → Web Analytics | **Off / do not enable** |
| Always Use HTTPS | SSL/TLS → Edge Certificates | **On** 🟢 |
| Browser Integrity Check | Security → Settings | **On** (turn off only if §5 shows `cf-mitigated`) |
| Speed Brain | Speed → Optimization → Content Optimization | Leave default (no-op on iOS Safari) |
| Cloudflare Access | Zero Trust → Access → Applications | **Do not create an application for this hostname** 🔴 |
| Under Attack Mode | Security | **Never** 🔴 |

---

## 8. What I verified vs. what I recalled

**✅ Verified against `developers.cloudflare.com` this session:**
- Full `originRequest` parameter table with defaults ([origin parameters](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/)) and the locally-managed `config.yml` ingress structure.
- cloudflared run parameters and env-var equivalents (`TUNNEL_TOKEN`, `--token-file`/`TUNNEL_TOKEN_FILE` ≥ 2025.4.0, `TUNNEL_TRANSPORT_PROTOCOL`, `TUNNEL_METRICS`, `NO_AUTOUPDATE`, `--loglevel`) and the `cloudflare/cloudflared` Docker image + `tunnel --no-autoupdate run` pattern.
- **Browser Cache TTL default = 4 hours on all plans**; the exact override conditions; **"Respect Existing Headers" exists and stops Cloudflare overriding or inserting `Cache-Control`**; dashboard location is the Caching/Configuration page.
- The complete default cached-file-extension list (JS and CSS included; **`.webmanifest` not included**); *"The Cloudflare CDN does not cache HTML or JSON by default"*; Cloudflare does not cache on `private`/`no-store`/`no-cache`/`max-age=0`; **Free/Pro/Business have Origin Cache Control enabled by default**.
- Cache Rules settings and their API modes (`respect_origin` / `override_origin` / `bypass_by_default` for both Edge TTL and Browser TTL); that choosing "Bypass cache" hides the other settings; dashboard path **Caching → Cache Rules**.
- **Cache Response Rules** exist (March 2026), are available on all plans, and can modify origin `Cache-Control`.
- Rocket Loader defers **all** JavaScript, rewrites HTML, is Beta/experimental; `data-cfasync="false"` semantics including the attribute-ordering requirement.
- **Auto Minify deprecated 2024-08-05**; current docs offer only the API to check/disable it.
- Bot Fight Mode: issues computational challenges; **cannot be excluded via WAF custom rules or Page Rules** (Skip/Bypass/Allow have no effect); *"may challenge API or mobile app traffic"*; **JavaScript Detections auto-enabled and cannot be disabled**; injects `/cdn-cgi/challenge-platform/…` into HTML; needs an HTML request first to issue `cf_clearance`.
- Email Address Obfuscation is **enabled automatically at signup**, modifies HTML, injects `email-decode.min.js`.
- Polish is **Pro/Business/Enterprise only, not Free**.
- Compression: Cloudflare sends `accept-encoding: br, gzip` to origin on all plans; passes origin-compressed content through when no content-altering feature is on; **must decompress and recompress when Automatic HTTPS Rewrites, Cloudflare Fonts, Email Obfuscation, Polish, Rocket Loader, JavaScript Detections, RUM, or Replace Insecure JS Libraries are enabled**; `cache-control: no-transform` prevents compression alteration; Brotli is now managed via **Compression Rules**.
- Speed Brain is **enabled by default on all plans** and requires **Chromium 121+**.
- Browser Integrity Check is **on by default** and challenges non-standard/absent user agents.
- **Security Level can no longer be set from the dashboard** (API/Terraform only; now effectively Under Attack toggle).
- Access policy actions (Allow / Block / Bypass / Service Auth); **Bypass disables enforcement and is not logged**; **service tokens use `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers and require the Service Auth action**; **`CF_Authorization` defaults to a 24-hour session**.
- All `cf-cache-status` values and meanings.
- The Access-breaks-offline-PWA failure is corroborated by multiple community reports (SW blocks the auth redirect; CF login URL is a per-request signed URL that cannot be reconstructed).

**⚠️ Partially verified — flagged inline:**
- Whether the zone-level Browser Cache TTL override applies to `DYNAMIC`/`BYPASS` responses. Official docs don't say; third-party sources say cacheable-only. **§3.1's fix is safe either way — apply it and confirm with §5.3(2).**
- Whether Auto Minify still *executes* for legacy zones that have it enabled, and the exact date the UI was removed.
- Whether Polish alters `Content-Type` for PWA icons / SVG.
- Whether Browser Integrity Check would ever challenge a service worker `fetch` from iOS Safari.
- Whether `Cache-Control: no-transform` suppresses HTML-rewriting features (it is documented only for compression).

**🧠 Recalled from memory, not confirmed in current docs — verify empirically:**
- Rocket Loader's specific behaviour with `<script type="module">` and its effect on `navigator.serviceWorker.register()` timing. Cloudflare documents neither. The mechanism makes it very likely; the community reports are consistent; **but treat "Rocket Loader breaks ES modules" as strongly-suspected rather than documented.** Turning it off costs you nothing, so turn it off regardless.
- nginx ≥ 1.21.4 maps `.js` to `text/javascript` (older versions: `application/javascript`).
- The `browser_cache_ttl` API value `0` = "Respect Existing Headers".
- iOS ITP evicting cookies/storage for infrequently-visited standalone web apps.
- iOS prompting for certificate selection under mTLS.
- cloudflared's `/ready` endpoint on the metrics port — **not** found in the run-parameters doc I fetched; use `docker compose logs` instead of relying on it.
- QUIC/UDP-7844 being blocked by consumer routers (widely reported, not in the docs I read).

**Sources:**
[Origin parameters](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/) · [Tunnel configuration file](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/configure-tunnels/local-management/configuration-file/) · [Tunnel run parameters](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/run-parameters/) · [Edge and Browser Cache TTL](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/) · [Set Browser Cache TTL](https://developers.cloudflare.com/cache/how-to/edge-browser-cache-ttl/set-browser-ttl/) · [Default Cache Behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/) · [Cache Rules settings](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/) · [Create a cache rule](https://developers.cloudflare.com/cache/how-to/cache-rules/create-dashboard/) · [Cache Response Rules](https://developers.cloudflare.com/cache/how-to/cache-response-rules/) · [Cache responses / cf-cache-status](https://developers.cloudflare.com/cache/concepts/cache-responses/) · [Rocket Loader](https://developers.cloudflare.com/speed/optimization/content/rocket-loader/) · [Rocket Loader: ignore JavaScripts](https://developers.cloudflare.com/speed/optimization/content/rocket-loader/ignore-javascripts/) · [Turn off Auto Minify via API](https://developers.cloudflare.com/speed/optimization/content/troubleshooting/disable-auto-minify/) · [Content compression](https://developers.cloudflare.com/speed/optimization/content/compression/) · [Speed Brain](https://developers.cloudflare.com/speed/optimization/content/speed-brain/) · [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) · [JavaScript detections](https://developers.cloudflare.com/bots/reference/javascript-detections/) · [Email Address Obfuscation](https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/) · [Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/) · [Security Level](https://developers.cloudflare.com/waf/tools/security-level/) · [Security settings](https://developers.cloudflare.com/security/settings/) · [Polish](https://developers.cloudflare.com/images/polish/) · [Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) · [Access service tokens](https://developers.cloudflare.com/cloudflare-one/identity/service-tokens/) · [Access authorization cookie](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/) · [HA-Cloudflare-Access-Recovery (community corroboration of the Access/SW failure)](https://github.com/mayerwin/HA-Cloudflare-Access-Recovery)