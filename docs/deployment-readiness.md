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
| Tests | 99 backend, 12 E2E including every write dialog |
| Account bootstrap | `pnpm admin:create` makes the first senior-management account on an empty database and refuses once any account exists; every later account is made on the Staff screen |
| CI | Lint, typecheck, build, test, and E2E against real MariaDB |
| Backups | `scripts/backup-db.sh`, verifies the dump is non-trivial before keeping it |
| Backend image | Builds (286 MB) and runs: starts under `NODE_ENV=production`, connects to MariaDB, `/health` returns ok |
| Frontend image | Builds (1.1 GB) and runs: serves `/en/login` and `/ar/login` with their real titles, reports healthy, and has the build-time API URL inlined into its bundles. Large because it ships real `node_modules` — Next's standalone output does not survive pnpm's symlinked store |

## Blocking — must be settled before going live

1. **No deployment target exists.** No host, no domain, no TLS, no registry.
   `compose.prod.yml` is written and validated by reading, never run.

2. **The eight seeded accounts share one password**, printed in the README.
   The seeds now refuse to run in production, so the risk is someone copying
   the dev database rather than the scripts. Real accounts no longer depend on
   the seed: senior management creates them on the Staff screen, and everyone
   can change their own password from the user menu. The first account on a
   fresh production database still has to be made by hand — see the runbook
   below.

3. **Nothing is monitored.** The 5xx filter is wired and has no transport,
   and there is no environment variable that gives it one — `setErrorReporter()`
   is never called, so the reporter is null. A production fault is written to
   stdout and nowhere else. Wiring a transport is a code change.

4. **Email is unconfigured.** `MAIL_HOST` points at Mailpit. Password reset
   OTPs will not reach anyone until a real relay is set.

5. **Storage: S3 is configured and verified** (2026-08-22). Bucket
   `company-for-work` in `us-east-1`, reached by a dedicated IAM user whose
   policy names only that bucket's ARN. Checked against the real bucket, not
   read off a console page: an upload returned a key, the signed URL fetched
   back byte-identical content, the *unsigned* URL returned **403** — which is
   what proves the bucket is private — and after deletion the signed URL
   returned 404. The probe object was removed.

   The local driver remains the default and is still what runs in development.
   The app warns at boot if it starts with `local` while `NODE_ENV=production`,
   but does not refuse.

## Not blocking, but incomplete

- Every endpoint the manual calls for now has a way in. The four §17
  documents open from their own rows, and attendance and warehouse transfer
  have screens.
- **Distributed rate limiting is in place but the limiter is per-instance
  database-backed** — correct for one instance and for several, since the counter
  lives in MariaDB, not in memory.

## Deliberately not done

- **Overhead is not allocated to jobs.** Margins are contribution margins,
  before overhead, and are labelled that way. How a company spreads vehicles,
  premises and idle time across jobs is an accounting policy; inventing one
  would produce a confident number that means nothing.
- **§23 التوسع المستقبلي** — the manual lists it as future scope. The
  customer portal is now built (`/portal`, CUSTOMER logins issued from the
  customer file and denied every staff route). The native field app,
  WhatsApp, online payment, accounting integration, AI and SaaS are not
  built and not claimed.

## First sign-in on a fresh database

Both seeds refuse to run with `NODE_ENV=production`, so a real deployment
starts with no accounts and nothing to sign in as. One script exists for that
single moment:

```bash
docker compose -f compose.prod.yml exec backend pnpm admin:create
```

It asks for an email, a full name, and a password twice — the password is not
echoed, and is never accepted as a command-line argument, because arguments are
readable in shell history and in the process list. It creates one
`SENIOR_MANAGEMENT` account and refuses to run again once any account exists,
so it cannot later be used to mint an administrator around the checks the API
enforces.

Everything after that first account is done in the app: senior management
creates accounts and sets roles on the Staff screen, and every user changes
their own password from the user menu.

For unattended provisioning the same script reads four lines from a pipe
(email, full name, password, password) instead of prompting. That puts the
password wherever the pipe came from, so prefer the interactive form.
