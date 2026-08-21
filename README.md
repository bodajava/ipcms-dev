# Pest Control Ops Platform

Operations platform for a pest-control company: customer → site → inspection → risk
assessment → quote → contract → visit scheduling → work order → field execution → materials →
review → report → invoice → collection → renewal. Full scope is documented in the original
operating manual the project was scoped from (not tracked in this repo).

**Status: business modules built; not yet deployed.** On the Phase 1/2 foundation (dark/light
mode, EN/AR RTL i18n, design system, JWT sessions with rotating refresh tokens, RBAC over the 8
roles, audit logging, OTP password reset) the domain is now implemented end to end: customers,
sites, inspections with findings, quotes, contracts, scheduling, work orders, inventory,
assets, teams, projects, complaints, invoicing and collection, reports, and a global search.

Known gaps are listed under [Not done](#not-done) rather than left to be discovered.

## Stack

- **Frontend** (`frontend/`): Next.js (App Router) + TypeScript, Tailwind, shadcn/ui, TanStack
  Query, React Hook Form + Zod, next-intl, next-themes.
- **Backend** (`backend/`): NestJS + TypeScript, REST (Swagger) + GraphQL, WebSocket, Prisma /
  PostgreSQL, Redis.

## Running locally

```bash
# 1. start Postgres + Redis + Mailpit (local SMTP capture)
docker compose up -d

# 2. backend
cd backend
cp ../.env.example .env   # then set JWT_ACCESS_SECRET (see below)
pnpm install
pnpm prisma migrate dev
pnpm prisma db seed       # roles + one dev account per role
pnpm dev                  # http://localhost:4000

# 3. frontend (separate terminal)
cd frontend
pnpm install
pnpm dev                  # http://localhost:3000
```

Mailpit's inbox is at <http://localhost:8026> — every OTP email the app sends
in development lands there and nothing leaves the machine.

## Dev accounts

Eight seeded accounts, one per role in the manual's §19 matrix, all on the
password `ChangeMe123!` — `admin@`, `ops@`, `sales@`, `supervisor@`,
`technician@`, `warehouse@`, `finance@`, `quality@` (all `@psases.dev`).

Exercising the password-reset flow genuinely changes a password, so those
accounts can drift from this list. To put them all back:

```bash
cd backend && npx tsx prisma/reset-dev-passwords.ts
```

`/auth/login` is rate limited to 10 attempts per minute per IP. Scripted
testing trips it easily, and the symptom is a 429 that looks like a wrong
password. Clear it with:

```bash
docker compose exec redis redis-cli --scan --pattern 'ratelimit:*' | xargs -r docker compose exec -T redis redis-cli DEL
```

## File storage and email

Both are configured entirely from env, so the same code runs locally and in
production.

**Storage** (`STORAGE_DRIVER`)

| Value | Behaviour |
| --- | --- |
| `local` (default) | Writes under `STORAGE_LOCAL_DIR`, served from `/uploads`. No account needed. |
| `s3` | Any S3-compatible bucket. Set `S3_BUCKET`, `S3_REGION`, and `S3_ENDPOINT` for MinIO/R2/Spaces. Credentials come from the standard AWS chain. |

Local disk is per-container and is lost on redeploy, so **any deployment
running more than one instance must use `s3`** — the app logs a warning if it
starts with `local` while `NODE_ENV=production`.

**Email** (`MAIL_HOST`) — OTP delivery. Points at Mailpit by default; set it to
SES, SendGrid, or any SMTP relay for production, with `MAIL_USER` /
`MAIL_PASSWORD` if the relay authenticates. With `MAIL_HOST` unset the app does
not pretend to send: it logs the code at `warn` and says so.

`JWT_ACCESS_SECRET` must be set or login will fail. Generate one with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Backend exposes: `GET /health`, Swagger UI at `/api/docs`, GraphQL playground at `/graphql`,
WebSocket `ping`→`pong` on the `/realtime` namespace, and `/auth/*` (login, refresh, logout,
password reset, me).

### Dev accounts

`pnpm prisma db seed` creates one account per role, all with the password `ChangeMe123!`:
`admin@` (senior management), `ops@`, `sales@`, `supervisor@`, `technician@`, `warehouse@`,
`finance@`, `quality@` — each `@psases.dev`. Dev only; never seed these into a real deployment.

### Auth notes

- Access tokens are short-lived JWTs held **in memory** on the client — never localStorage.
- Refresh tokens are opaque, stored hashed, and **rotate on every use**. Presenting an
  already-rotated token is treated as theft and revokes all of that user's sessions.
- Password-reset OTPs are generated and verified for real, but **delivery is a dev stub** that
  logs the code to the server console — no SMS/email provider is configured yet.

## Resetting the database

`prisma migrate reset` applies migrations but does **not** run the seed here, and the demo data
lives in a second script. One command does both:

```bash
cd backend && pnpm db:reset      # migrations + roles/users + demo data
cd backend && pnpm db:demo       # demo data only, on an existing database
```

`seed-demo.ts` seeds the roles and users itself if the table is empty, and is safe to re-run.

## The operating cycle, end to end

`scripts/cycle-check.mjs` walks the manual's own §20 scenario against a running
server: it registers a new customer, books and carries out an inspection,
agrees a treatment plan, quotes, converts the quote to a contract, generates
the visit schedule, assigns and starts a visit as the technician, records
materials and a signature, has the supervisor review it, issues the service
report, invoices, collects, and checks the next visit is already booked.

```bash
cd backend && pnpm cycle:check
```

Eighteen steps. Any one of them failing stops the run and names the step, so a
break anywhere along the spine is obvious rather than showing up later as a
missing record.

## Tests

```bash
cd backend  && pnpm test                              # unit + contract tests
cd frontend && EXPOSE_TESTING_API=1 pnpm exec playwright test   # needs the backend running
```

The Playwright suite includes `write-dialogs.spec.ts`, which opens every create/update dialog,
submits it, and fails on any non-2xx write. It exists because the stock adjustment dialog once
shipped sending a field the endpoint did not have: it rendered perfectly and saved nothing.

## Not done

- **No deployment has happened.** `compose.prod.yml` and the Dockerfiles are written but have
  not been run anywhere.
- **Error reporting is inert.** The 5xx filter is wired but no `SENTRY_DSN` is set, so nothing
  is sent anywhere.
- **The seeded accounts all share one password.** Fine for development; they must not reach a
  real deployment.
- **Manual sections §1, §3 and §10 are unaccounted for.** Every other section the code
  references (§2, §4–§9, §11–§21) has a module behind it. Whether those three describe software
  at all cannot be settled from this repo — the operating manual is not tracked here.

## Roadmap

1. ~~Foundation~~ — theming, i18n, design system, stack wiring.
2. ~~Auth~~ — JWT access/refresh, RBAC guards, audit-log interceptor, OTP + rate limiting via Redis.
3. ~~Core domain~~ — customers → sites → inspections → risk assessment → quotes → contracts.
4. ~~Scheduling, work orders, the phone-first technician flow.~~
5. ~~Materials/pesticides, warehouses, equipment/vehicles.~~
6. ~~Complaints/quality, invoicing/collection.~~
7. ~~Reports, admin dashboard aggregation~~ — renewal reminders and inventory-expiry alerts are
   surfaced on the dashboard, but nothing sends them anywhere yet.
