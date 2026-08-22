# syntax=docker/dockerfile:1

# Multi-stage: the runner carries only production dependencies and the build
# output, so the image does not ship the toolchain or the source.
FROM node:22-alpine AS base
RUN corepack enable
# Without this, pnpm asks before purging node_modules and aborts with
# ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY, because there is no terminal to
# ask on. It is what made the image fail to build at all.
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
# The Prisma client is generated code, not a package — it has to be produced
# before tsc runs or the build cannot resolve its imports.
RUN pnpm prisma generate && pnpm build

# ---- production dependencies only -------------------------------------------
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---- runner -----------------------------------------------------------------
FROM node:22-alpine AS runner
RUN corepack enable \
  && apk add --no-cache font-noto font-noto-arabic \
  && addgroup -S app \
  && adduser -S app -G app
WORKDIR /app
ENV NODE_ENV=production

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/generated ./generated
COPY --from=build /app/prisma ./prisma
COPY package.json prisma.config.ts ./

# Uploads only matter for the local storage driver; on more than one instance
# STORAGE_DRIVER=s3 is required and this directory goes unused.
RUN mkdir -p /app/uploads && chown -R app:app /app
USER app

EXPOSE 4000
# Hits the app's own health endpoint, which checks Postgres and Redis — a
# process that is up but cannot reach its database is not healthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"

# tsconfig includes prisma/*.ts alongside src/, so TypeScript roots the
# output at the common ancestor and the entrypoint lands at dist/src/.
CMD ["node", "dist/src/main.js"]
