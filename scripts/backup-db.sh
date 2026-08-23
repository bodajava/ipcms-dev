#!/usr/bin/env bash
#
# MariaDB backup for the pest-control platform.
#
# Writes a compressed SQL dump and prunes anything older than the retention
# window.
#
#   ./scripts/backup-db.sh                    # uses DATABASE_URL from backend/.env
#   BACKUP_DIR=/mnt/backups ./scripts/backup-db.sh
#
# For a real deployment run this from cron/systemd and copy the output
# off-box — a backup on the same disk as the database is not a backup. On
# shared hosting without cron access, most control panels offer a scheduled
# "MySQL backup" feature instead — use that and skip this script.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

# Load DATABASE_URL from backend/.env when it is not already in the env.
if [ -z "${DATABASE_URL:-}" ] && [ -f "$ROOT/backend/.env" ]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "$ROOT/backend/.env" | head -1 | cut -d= -f2- | tr -d '"')"
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set and backend/.env does not define it" >&2
  exit 1
fi

# mysql://user:password@host:port/database
if [[ "$DATABASE_URL" =~ ^mysql://([^:]+):([^@]+)@([^:/]+):?([0-9]*)/([^?]+) ]]; then
  DB_USER="${BASH_REMATCH[1]}"
  DB_PASSWORD="${BASH_REMATCH[2]}"
  DB_HOST="${BASH_REMATCH[3]}"
  DB_PORT="${BASH_REMATCH[4]:-3306}"
  DB_NAME="${BASH_REMATCH[5]}"
else
  echo "Could not parse DATABASE_URL (expected mysql://user:pass@host:port/db)" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/ipcms-$STAMP.sql.gz"

echo "Backing up to $TARGET"

# Runs mysqldump inside the mariadb container when it is available, so no
# client install is required on the host; falls back to a local mysqldump.
if docker compose -f "$ROOT/docker-compose.yml" ps mariadb --status running >/dev/null 2>&1; then
  docker compose -f "$ROOT/docker-compose.yml" exec -T mariadb \
    mariadb-dump --single-transaction -u "$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" | gzip > "$TARGET"
else
  mysqldump --single-transaction -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p"$DB_PASSWORD" "$DB_NAME" | gzip > "$TARGET"
fi

# A dump that failed part-way can still leave a file behind, so the size is
# checked rather than trusting the exit code alone.
SIZE=$(wc -c < "$TARGET")
if [ "$SIZE" -lt 512 ]; then
  echo "Backup is only ${SIZE} bytes — treating as failed" >&2
  rm -f "$TARGET"
  exit 1
fi

echo "Wrote $(du -h "$TARGET" | cut -f1)"

DELETED=$(find "$BACKUP_DIR" -name 'ipcms-*.sql.gz' -mtime "+$RETENTION_DAYS" -print -delete | wc -l | tr -d ' ')
[ "$DELETED" -gt 0 ] && echo "Pruned $DELETED backup(s) older than ${RETENTION_DAYS}d"

echo "Restore with:"
echo "  gunzip -c $TARGET | mysql -h \"\$DB_HOST\" -u \"\$DB_USER\" -p\"\$DB_PASSWORD\" \"\$DB_NAME\""
