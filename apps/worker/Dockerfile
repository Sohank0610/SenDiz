# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/worker/package.json apps/worker/
COPY packages/db/package.json packages/db/
COPY packages/adapters/package.json packages/adapters/
COPY packages/billing/package.json packages/billing/
RUN pnpm install --frozen-lockfile --filter @sendiz/worker...
COPY tsconfig.base.json ./
COPY apps/worker apps/worker
COPY packages/db packages/db
COPY packages/adapters packages/adapters
COPY packages/billing packages/billing
RUN pnpm --filter @sendiz/worker build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production WORKER_HEALTH_PORT=8081
# ffmpeg strips video metadata (GPS); sharp is a native module installed for musl.
RUN apk add --no-cache ffmpeg && addgroup -S app -g 1001 && adduser -S app -u 1001 -G app \
  && npm install --omit=dev --no-audit --no-fund sharp@0.35.6
COPY --from=build --chown=app:app /repo/apps/worker/dist/index.mjs ./index.mjs
# Noto fonts for Indic report PDFs (packages/billing/src/fonts.ts reads SENDIZ_FONTS_DIR).
COPY --from=build --chown=app:app /repo/packages/billing/fonts ./fonts
ENV SENDIZ_FONTS_DIR=/app/fonts/
USER app
EXPOSE 8081
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8081/healthz || exit 1
CMD ["node", "index.mjs"]
