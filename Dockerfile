# Three small images from one file, one per container (docker-compose.yml builds each by target):
#
#   app      Express, accounts, the database. No browser, no way to run one.
#   scanner  Chromium and nothing else: no secrets, no database, no route to the internet or the app.
#   egress   The single, checked way out for the scanner's browser. No secrets, no volumes.
#
# Builds on both arm64 (Oracle Ampere) and amd64.

FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---- scanner ---------------------------------------------------------------------------------
# The tag must match the playwright version in server/package-lock.json,
# or the bundled Chromium won't be found. Bump both together.
FROM mcr.microsoft.com/playwright:v1.63.0-noble AS scanner
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src/scanner ./src/scanner
COPY server/src/middleware ./src/middleware
COPY server/src/origin.js ./src/origin.js
# The Unix socket and the signing key live here, on a volume shared with the app and nothing else.
RUN mkdir -p /run/scanner && chown pwuser:pwuser /run/scanner
VOLUME /run/scanner
USER pwuser
CMD ["node", "src/scanner/main.js"]

# ---- egress ----------------------------------------------------------------------------------
FROM node:24-slim AS egress
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json ./
COPY server/src/egress ./src/egress
COPY server/src/scanner/egressProxy.js ./src/scanner/egressProxy.js
COPY server/src/middleware/validateUrl.js ./src/middleware/validateUrl.js
USER 1001:1001
EXPOSE 3128
CMD ["node", "src/egress/service.js"]

# ---- app (the default target: it is last) -----------------------------------------------------
FROM node:24-slim AS app
ENV NODE_ENV=production PORT=3000
# uid 1001 owns the existing /data volume (it was pwuser in the old single image): keep it.
RUN groupadd -g 1001 sluicify && useradd -u 1001 -g 1001 -M -s /usr/sbin/nologin sluicify
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY server/scripts/restore-backup.js ./scripts/restore-backup.js
COPY server/scripts/reconcile.js ./scripts/reconcile.js
COPY --from=web /app/web/dist /app/web/dist
# The database lives here; mount a volume on it (docker-compose.yml does).
ENV DATA_DIR=/data
RUN mkdir -p /data /ledger /run/scanner && chown 1001:1001 /data /ledger /run/scanner
VOLUME /data
VOLUME /ledger
USER 1001:1001
EXPOSE 3000
CMD ["node", "src/index.js"]
