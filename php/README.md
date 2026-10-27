# IPCMS on PHP-only hosting

The whole app runs on a PHP host (Apache, PHP 8.2+, MySQL/MariaDB) with no Node:

- `public/` is the web root: the static export of the Next.js frontend, `index.php` (the API front controller) and `.htaccess`.
- `src/` is the API, a PHP port of the NestJS backend over the same database (`backend/prisma/schema.prisma`).
- `.env` sits next to `public/`, outside the web root.

Required PHP extensions: `pdo_mysql`, `mbstring`, `bcmath`, `gd`, `openssl`, `json`. No Composer packages.

## Build the frontend

```bash
cd frontend
node scripts/build-static.mjs      # writes the static site into php/public
```

## Deploy

1. Create the MySQL database in cPanel. Import an existing dump, or run `pnpm prisma migrate deploy` once from any machine that has Node and can reach the database.
2. Upload the contents of `php/` so that `public/` is the document root (on Hostinger: upload the whole `php/` folder to your home directory and point the domain's document root at `php/public`; `index.php` finds `src/` and `.env` through its parent folder, so the layout must stay as is).
3. Copy `.env.example` to `.env` and fill it in: `DATABASE_URL`, a long random `JWT_ACCESS_SECRET`, `STORAGE_PUBLIC_URL` (your domain), and `TZ` (e.g. `Africa/Cairo`) so "today" means the local day.
4. Make `public/uploads/` and `storage/` (logs, cron lock) writable (`chmod 775`).
5. Open the site, sign in, and create the first administrator through `/en/setup` on a fresh database.
6. Add the cron job below (recommended; the app works without it, see "Scheduled jobs").

## Scheduled jobs

The Node API had no scheduler either: its periodic work ran on traffic, plus an optional Vercel Cron call to `/stock-alerts/sweep` (daily at 05:00 UTC, `backend/vercel.json`). On a PHP host the same work is done by one CLI script, `bin/cron.php`. Add it in cPanel (Cron Jobs) or hPanel (Advanced, Cron jobs) to run **every hour**:

```
0 * * * * /usr/local/bin/php /home/USER/php/bin/cron.php >> /home/USER/php/storage/logs/cron.log 2>&1
```

Use the PHP 8.2+ CLI path your host shows next to the cron form (`/usr/local/bin/php`, `/usr/bin/php` or `/opt/cpanel/ea-php83/root/usr/bin/php`) and the real path of the folder you uploaded. Every job is idempotent, the digest is claimed once a day, and a run that starts while the previous one is still going exits at once, so a shorter interval is harmless.

| Job | What it does | Node equivalent |
| --- | --- | --- |
| `bootstrap` | Creates the default chart of accounts + main cash box and the default leave types when missing | Run when the API booted (`LedgerService`, `LeaveService`) |
| `quotes` | Marks open quotes past their validity `EXPIRED` and records it on the timeline | Done lazily whenever quotes were read; now also without visitors |
| `stock` | Re-evaluates every stock condition (low, expiring, expired, negative, ledger drift), notifies, sends the daily digest email at `stockDigestHour` (company time zone), purges read notifications older than 90 days | `GET`/`POST /stock-alerts/sweep` (the Vercel cron) |
| `kv` | Deletes lapsed rate-limit and one-time-code rows | Opportunistic ~1% of writes |

```bash
php bin/cron.php              # all jobs, one line each; exit status 1 if a job failed
php bin/cron.php --only=stock # just the sweep and digest
php bin/cron.php -v           # also echo what is written to storage/logs/app.log
php bin/cron.php --list
```

Without cron nothing breaks: stock-changing screens refresh their products immediately, the notification bell's poll runs the full sweep at most hourly (after the response is sent), and quotes expire when they are read. What cron adds is the digest email and expiry checks on a day nobody opens the app.

**Only URL-based cron available?** Set `CRON_SECRET` in `.env` and call the sweep over HTTP (it runs the `stock` job only; without `CRON_SECRET` the routes answer 404):

```bash
curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://yourdomain.com/api/backend/stock-alerts/sweep
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://yourdomain.com/api/backend/stock-alerts/sweep   # the Vercel Cron form (GET)
```

### Email (SMTP)

Password-reset codes and the stock digest are sent with a built-in SMTP client (no Composer packages), configured like the Node API:

| Key | Meaning |
| --- | --- |
| `MAIL_HOST` | The SMTP relay. Empty = email off (see below) |
| `MAIL_PORT` | `465` = implicit TLS; any other port (default `587`) starts in clear and upgrades with STARTTLS when the relay offers it |
| `MAIL_USER`, `MAIL_PASSWORD` | Turns on authentication (AUTH LOGIN, or AUTH PLAIN when that is all the relay offers). The password is never sent unencrypted to anything but `localhost` |
| `MAIL_FROM` | `Name <address>`; default `Pest Control Ops <no-reply@ipcms.local>` |
| `MAIL_SECURE` | `true` forces implicit TLS on a port other than 465 |
| `MAIL_TLS_VERIFY` | `false` accepts a self-signed certificate (default: verify) |
| `APP_URL` | Site address for the link in the digest (falls back to `CORS_ORIGIN`) |

With `MAIL_HOST` empty nothing is sent and nothing throws: a password-reset code is written to `storage/logs/app.log` (as on Node), and `bin/cron.php` writes each digest it would have sent to the same log, once a day, without using up that day's real digest. A failed digest delivery is logged and never stops the other recipients; a failed password-reset email answers 503 (as on Node) so nobody waits for a code that is not coming.

## Web Push

Notifications are also pushed to subscribed devices (Android Chrome, desktop browsers, installed iOS 16.4+ home-screen apps), so they arrive with the app closed. `src/Services/WebPush.php` implements RFC 8291 payload encryption and RFC 8292 VAPID with OpenSSL and curl only. The VAPID key pair is created on first use in `storage/vapid.json` (git-ignored; back it up, since a new key invalidates every subscription). `VAPID_SUBJECT` (optional, e.g. `mailto:admin@yourdomain.com`) is the contact given to push services and defaults to the address in `MAIL_FROM`. Subscriptions are kept in the key-value table (`push:subs:<userId>`, at most 10 devices per user); a 404/410 from the push service removes the subscription. Routes: `GET /notifications/push/key`, `POST /notifications/push/subscribe`, `POST /notifications/push/unsubscribe`. The push is sent after the response, from the same code path that stores a notification.

## Differences from the Node deployment

- No realtime socket: notifications arrive by polling.
- Local file storage only (`public/uploads`); signature images are never served as files.
- PDFs are drawn in the browser, not by the API: PHP has no PDF engine, so the PDF routes (`/quotes/:id/pdf`, `/invoices/:id/pdf`, `/reports/pdf`, `/hr/payroll-runs/:id/pdf`, `/hr/payslips/:id/pdf`, `/hr/me/payslips/:id/pdf`, `/sites/:siteId/devices/labels`) answer `?format=json` with the data the Node API hands to its renderer, and the static frontend (built with `NEXT_PUBLIC_CLIENT_PDF=1` by `scripts/build-static.mjs`) lays out the same document with PDFKit's browser build (`frontend/src/lib/pdf-render`, fonts in `public/fonts`). Without `format=json` those routes still answer 501.

## Checking parity with the Node API

With both running against the same database:

```bash
php tools/parity.php
```
