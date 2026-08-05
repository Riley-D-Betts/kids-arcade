# syntax=docker/dockerfile:1

# ---- build ------------------------------------------------------------------
FROM node:24-alpine AS build

WORKDIR /app

# Copy the lockfile first so `npm ci` is cached independently of source edits.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# verify-dist runs INSIDE the build, not just in CI. A broken artifact must not
# be able to produce an image at all — the failure modes it catches (a
# backslash in the precache list, a missing icon, an unhashed asset served
# immutable) are all invisible until the app is offline on a tablet.
RUN npm run build && node tools/verify-dist.mjs

# ---- runtime ----------------------------------------------------------------
# nginx-unprivileged runs as uid 101 with no setuid binaries and listens on an
# unprivileged port by default.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

# The default config ships a server on 8080 that would shadow ours.
COPY --chown=nginx:nginx docker/nginx.conf /etc/nginx/nginx.conf
COPY --chown=nginx:nginx docker/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build --chown=nginx:nginx /app/dist /usr/share/nginx/html

USER nginx
EXPOSE 8080

# BusyBox wget is already in the image; no extra package needed.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:8080/healthz | grep -q ok

CMD ["nginx", "-g", "daemon off;"]
