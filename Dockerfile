# Builds on both arm64 (Oracle Ampere) and amd64.

FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# The tag must match the playwright version in server/package-lock.json,
# or the bundled Chromium won't be found. Bump both together.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
ENV NODE_ENV=production PORT=3000
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=web /app/web/dist /app/web/dist
USER pwuser
EXPOSE 3000
CMD ["node", "src/index.js"]
