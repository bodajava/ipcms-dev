#!/usr/bin/env bash
#
# Postgres backup for the pest-control platform.
#
# Writes a compressed custom-format dump (pg_restore can then restore
# selectively) and prunes anything older than the retention window.
#
#   ./scripts/backup-db.sh                    # uses DATABASE_URL from backend/.env
#   BACKUP_DIR=/mnt/backups ./scripts/backup-db.sh
#
# For a real deployment run this from cron/systemd and copy the output
# off-box — a backup on the same disk as the database is not a backup.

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

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/psases-$STAMP.dump"

echo "Backing up to $TARGET"

# Runs pg_dump inside the postgres container when it is available, so no
# client install is required on the host; falls back to a local pg_dump.
if docker compose -f "$ROOT/docker-compose.yml" ps postgres --status running >/dev/null 2>&1; then
  docker compose -f "$ROOT/docker-compose.yml" exec -T postgres \
    pg_dump --format=custom --no-owner --dbname "$DATABASE_URL" > "$TARGET"
else
  pg_dump --format=custom --no-owner --dbname "$DATABASE_URL" --file "$TARGET"
fi

# A dump that failed part-way can still leave a file behind, so the size is
# checked rather than trusting the exit code alone.
SIZE=$(wc -c < "$TARGET")
if [ "$SIZE" -lt 1024 ]; then
  echo "Backup is only ${SIZE} bytes — treating as failed" >&2
  rm -f "$TARGET"
  exit 1
fi

echo "Wrote $(du -h "$TARGET" | cut -f1)"

DELETED=$(find "$BACKUP_DIR" -name 'psases-*.dump' -mtime "+$RETENTION_DAYS" -print -delete | wc -l | tr -d ' ')
[ "$DELETED" -gt 0 ] && echo "Pruned $DELETED backup(s) older than ${RETENTION_DAYS}d"

echo "Restore with:"
echo "  pg_restore --clean --if-exists --no-owner --dbname \"\$DATABASE_URL\" $TARGET"
