# Deployment readiness

What stands between this build and a live deployment, and what is already
done. Written after an audit on 2026-08-20, not from memory — every claim
below was checked against the code or by running something.

## Done

| Area | State |
| --- | --- |
| Manual coverage | 24 of 24 sections — see [manual-coverage.md](manual-coverage.md) |
| Auth | JWT access + rotating refresh with reuse detection, RBAC over 8 roles, OTP reset |
| Security headers | helmet applied; CSP on in production, off in dev so Swagger UI loads |
| Rate limiting | 10/min on login, 3/15min on reset request, plus a 600/min per-client abuse ceiling on everything else |
| Seeds | `seed.ts` and `seed-demo.ts` exit non-zero under `NODE_ENV=production` |
| Uploads | Capped by `MAX_UPLOAD_BYTES`, content type checked |
| Audit log | Global interceptor on every mutating request |
| Tests | 77 backend, 12 E2E including every write dialog |
| CI | Lint, typecheck, build, test, and E2E against real Postgres and Redis |
| Backups | `scripts/backup-db.sh`, verifies the dump is non-trivial before keeping it |

## Blocking — must be settled before going live

1. **The production images have never been built successfully.** The
   Dockerfiles exist and their entrypoint was corrected after being wrong,
   but `docker build` has not completed once: the machine ran out of disk
   both times it was attempted. Until an image builds and starts, treat the
   deployment story as unproven.

2. **No deployment target exists.** No host, no domain, no TLS, no registry.
   `compose.prod.yml` is written and validated by reading, never run.

3. **The eight seeded accounts share one password**, printed in the README.
   The seeds now refuse to run in production, so the risk is someone copying
   the dev database rather than the scripts. Real accounts have to be created
   another way — there is no admin user-creation UI, only the seed.

4. **Nothing is monitored.** The 5xx filter is wired and has no transport:
   with `SENTRY_DSN` unset, a production fault is written to stdout and
   nowhere else.

5. **Email is unconfigured.** `MAIL_HOST` points at Mailpit. Password reset
   OTPs will not reach anyone until a real relay is set.

6. **Storage must move to S3.** The local driver writes to the container
   filesystem, which is lost on every redeploy. The app warns at boot if it
   starts with `local` while `NODE_ENV=production`, but does not refuse.

## Not blocking, but incomplete

- **36 endpoints have no UI caller.** Most are intentional (GraphQL, auth
  plumbing, reference data). The ones that matter are the features built last:
  treatment plans (§6), re-treatment (§14), job cost and customer
  profitability (§17), and the four §17 documents — inspection report, service
  report, customer history, contract visits. All work; none has a button.
- **Quality checklists have no UI.** The endpoints and the templates exist;
  a supervisor cannot fill one in from the app.
- **No admin screen for users or roles.** Adding staff means a database write.
- **Distributed rate limiting is in place but the limiter is per-instance
  Redis-backed** — correct for one instance and for several, since the counter
  lives in Redis, not in memory.

## Deliberately not done

- **Overhead is not allocated to jobs.** Margins are contribution margins,
  before overhead, and are labelled that way. How a company spreads vehicles,
  premises and idle time across jobs is an accounting policy; inventing one
  would produce a confident number that means nothing.
- **§23 التوسع المستقبلي** — the manual lists it as future scope: customer
  portal, field app, WhatsApp, online payment, accounting integration, maps,
  AI, multi-branch, SaaS. None is built and none is claimed.
