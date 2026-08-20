# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
RUN corepack enable
# Without this, pnpm asks before purging node_modules and aborts with
# ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY, because there is no terminal to
# ask on. The backend Dockerfile needed the same and got it first.
ENV CI=true
# Next's standalone output traces a flat node_modules. pnpm's default
# symlinked store leaves Next resolving @swc/helpers through its own nested
# .pnpm path, which the trace does not carry — the built image started and
# immediately died on MODULE_NOT_FOUND. Hoisting only inside the image keeps
# local development on pnpm's normal layout.
ENV NPM_CONFIG_NODE_LINKER=hoisted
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

# ---- runner -----------------------------------------------------------------
FROM node:22-alpine AS runner
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1

# Standalone output bundles only the files actually reached, so node_modules
# is not copied wholesale. Requires `output: "standalone"` in next.config.
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public

USER app
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/en').then(r=>r.ok?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
