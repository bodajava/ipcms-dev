# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
RUN corepack enable
# Without this, pnpm asks before purging node_modules and aborts with
# ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY, because there is no terminal to
# ask on. The backend Dockerfile needed the same and got it first.
ENV CI=true
WORKDIR /app

# ---- dependencies -----------------------------------------------------------
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# ---- build ------------------------------------------------------------------
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* is inlined at build time, not read at runtime, so the API URL
# has to be supplied here — a runtime env var would be ignored.
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# ---- production dependencies only -------------------------------------------
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---- runner -----------------------------------------------------------------
FROM node:22-alpine AS runner
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1

# Next's standalone output was the obvious choice here and does not survive
# pnpm's symlinked store: its trace resolves @swc/helpers through a nested
# .pnpm path it does not carry, and the container died on MODULE_NOT_FOUND
# every time — with the linker hoisted by env var and by .npmrc alike. This
# ships the real production dependencies and starts Next normally. The image
# is larger; it runs.
COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/.next ./.next
COPY --from=build --chown=app:app /app/public ./public
COPY --chown=app:app package.json next.config.ts ./
COPY --chown=app:app src/i18n ./src/i18n
COPY --chown=app:app messages ./messages

USER app
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/en').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"

# Next directly, not through pnpm: `pnpm start` runs a dependency-status
# check first, which tries to reinstall inside the container and fails.
CMD ["node_modules/.bin/next", "start"]
