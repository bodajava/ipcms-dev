# instant-nav rig

How this repo produces a trustworthy `instant()` verdict. Written once (per the
`next-cache-components-optimizer` skill, phase 0); later runs read this instead
of rediscovering.

## 1. BUILD

```bash
cd frontend
EXPOSE_TESTING_API=1 pnpm build
```

Cache Components is on (`cacheComponents: true` in `next.config.ts`). The whole
app is one Next app; there is no separate build per route.

## 2. EXPOSE

`experimental.exposeTestingApiInProductionBuild` is wired to
`process.env.EXPOSE_TESTING_API === '1'`. Without it `instant()` silently
no-ops and the test passes vacuously, so the env var must be set on **every**
build being measured — and never in a real deployment.

## 3. RUN

```bash
EXPOSE_TESTING_API=1 pnpm start --port 3100
```

A local `next build && next start` is the rig. Never measure on `next dev`: it
does not prefetch and its lock is unreliable.

The API backend must also be up, since the authenticated views read from it:

```bash
docker compose up -d          # Postgres + Redis
cd backend && pnpm start      # http://localhost:4000
```

## 4. TEST USER

`admin@psases.dev` / `ChangeMe123!` — seeded by `prisma/seed.ts`, role
`SENIOR_MANAGEMENT`, so every module page is visible to it. A lower-privileged
role (e.g. `TECHNICIAN`) would 403 on the dashboard and produce a RED for the
wrong reason.

Auth shape matters for this rig: the access token lives **in memory** and the
refresh token in an httpOnly cookie scoped to `/auth`. A page reload therefore
always costs one `POST /auth/refresh` round trip before any data can load —
which is exactly why the shell must not wait on it.

## 5. DRIFT

Things that make a verdict untrustworthy here:

- Backend down → every page renders its error state, not its shell.
- Empty database → tables render the empty state; seed with
  `pnpm tsx prisma/seed-demo.ts` first.
- Wrong role → 403 view instead of the shell.
- Port collision: a stray Docker process holds `:3000` on this machine, so the
  rig pins `:3100` rather than trusting the default.

## 6. LOOP / LIVENESS

Local build, so no deploy staleness to poll: the artifact under test is
whatever `pnpm build` just wrote. Liveness probe is simply that
`http://localhost:3100/en/login` returns 200 before the suite starts;
`webServer` in `playwright.config.ts` handles the wait.
