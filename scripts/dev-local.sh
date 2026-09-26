#!/usr/bin/env bash
# Run the whole of IPCMS on this machine with one command:
#
#   ./scripts/dev-local.sh            # first run: DB, .env, install, migrate, demo data, start
#   ./scripts/dev-local.sh --reseed   # also reload the demo data (resets demo records)
#
# Then open http://localhost:3000 and sign in as admin@ipcms.dev / ChangeMe123!
# Ctrl+C stops both servers. The database keeps running in Docker
# (`docker compose stop` to stop it).
#
# Needs: Node 22, pnpm (or corepack), Docker Desktop running. Development only:
# the demo accounts share one published password.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
LOGS="$ROOT/.dev-logs"
mkdir -p "$LOGS"
RESEED=0
[[ "${1:-}" == "--reseed" ]] && RESEED=1

say() { printf '\n\033[1;33m▶ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

say "Checking prerequisites"
command -v node >/dev/null || die "Node.js is not installed (need 22.x): https://nodejs.org"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" == "22" ]] || echo "  ! Node $(node -v) found; the project targets 22.x (nvm install 22 && nvm use 22)."
if ! command -v pnpm >/dev/null; then
  command -v corepack >/dev/null || die "pnpm is not installed: npm i -g pnpm"
  corepack enable
fi
command -v docker >/dev/null || die "Docker is not installed: https://www.docker.com/products/docker-desktop"
docker info >/dev/null 2>&1 || die "Docker is installed but not running — open Docker Desktop and try again."

# free_port START — the first port from START up that nothing is listening on.
free_port() {
  local p
  for p in $(seq "$1" $(($1 + 20))); do
    port_busy "$p" || { echo "$p"; return 0; }
  done
  return 1
}
# pick_port NAME DEFAULT — an explicitly set port must be free; the default
# moves up to the next free one (another project often holds 3000 or 4000).
pick_port() {
  local name="$1" default="$2" chosen
  eval "chosen=\"\${$1:-}\""
  if [[ -n "$chosen" ]]; then
    port_busy "$chosen" && die "Port $chosen ($name) is already in use — pick another one."
    echo "$chosen"; return
  fi
  chosen="$(free_port "$default")" || die "No free port found near $default for $name."
  [[ "$chosen" != "$default" ]] && echo "  Port $default is in use by something else; using $chosen instead." >&2
  echo "$chosen"
}
API_PORT="$(pick_port API_PORT 4000)"
WEB_PORT="$(pick_port WEB_PORT 3000)"

# host_port CONTAINER PORT — the host port a running project container already
# publishes PORT on (so a second run reuses it instead of guessing), or nothing.
host_port() {
  [[ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" == "true" ]] || return 0
  docker port "$1" "$2/tcp" 2>/dev/null | head -n1 | sed 's/.*://'
}
# docker_port VAR CONTAINER PORT DEFAULT — explicit VAR, else the running
# container's own port, else DEFAULT if free, else the next free one after it.
docker_port() {
  local chosen
  eval "chosen=\"\${$1:-}\""
  [[ -n "$chosen" ]] && { echo "$chosen"; return; }
  chosen="$(host_port "$2" "$3")"
  [[ -n "$chosen" ]] && { echo "$chosen"; return; }
  chosen="$(free_port "$4")" || die "No free port found near $4 for $2."
  [[ "$chosen" != "$4" ]] && echo "  Port $4 is in use by something else; using $chosen for $2." >&2
  echo "$chosen"
}
DB_PORT="$(docker_port IPCMS_DB_PORT ipcms-mariadb 3306 3306)"
MAIL_PORT="$(docker_port IPCMS_MAIL_PORT ipcms-mailpit 1025 1026)"
MAIL_UI_PORT="$(docker_port IPCMS_MAIL_UI_PORT ipcms-mailpit 8025 8026)"

# An image cached for another CPU (an amd64 mariadb on an Apple Silicon Mac,
# say, pulled earlier or under DOCKER_DEFAULT_PLATFORM) dies at once with
# "exec format error". Pin the platform to the Docker engine's own CPU and
# replace any mismatched cached image.
export IPCMS_DB_IMAGE="${IPCMS_DB_IMAGE:-mariadb:11.4}"
DOCKER_ARCH="$(docker version --format '{{.Server.Arch}}' 2>/dev/null || true)"
if [[ -n "$DOCKER_ARCH" ]]; then
  export DOCKER_DEFAULT_PLATFORM="linux/$DOCKER_ARCH"
  for img in "$IPCMS_DB_IMAGE" axllent/mailpit:latest; do
    have="$(docker image inspect -f '{{.Architecture}}' "$img" 2>/dev/null || true)"
    if [[ -n "$have" && "$have" != "$DOCKER_ARCH" ]]; then
      echo "  $img is cached as a $have image but Docker runs on $DOCKER_ARCH; downloading the right one."
      docker compose down >/dev/null 2>&1 || true
      docker rmi -f "$img" >/dev/null
      docker pull --platform "linux/$DOCKER_ARCH" "$img"
    fi
  done
fi

compose_up() {
  IPCMS_DB_PORT="$DB_PORT" IPCMS_MAIL_PORT="$MAIL_PORT" IPCMS_MAIL_UI_PORT="$MAIL_UI_PORT" \
    docker compose up -d \
    || die "Docker could not start the database/mail containers (see the error above). A port may be held by another project's container: docker ps"
}
say "Starting MariaDB ($IPCMS_DB_IMAGE) + Mailpit (Docker, DB on port $DB_PORT)"
compose_up
# The first start initialises the data volume, which can take a couple of
# minutes on a laptop. A container that exits or keeps restarting will never
# get there, so that is reported at once, with its log.
printf '  waiting for the database (the first start can take a couple of minutes)'
DB_HEALTH=""
REPULLED=0
for _ in $(seq 1 150); do
  DB_HEALTH="$(docker inspect -f '{{.State.Health.Status}}' ipcms-mariadb 2>/dev/null || true)"
  [[ "$DB_HEALTH" == "healthy" ]] && break
  DB_STATE="$(docker inspect -f '{{.State.Status}}' ipcms-mariadb 2>/dev/null || true)"
  if [[ "$DB_STATE" == "exited" || "$DB_STATE" == "dead" || "$(docker inspect -f '{{.RestartCount}}' ipcms-mariadb 2>/dev/null || echo 0)" -ge 3 ]]; then
    # "exec format error" with a matching CPU means the cached image itself is
    # broken (a corrupt or mixed-platform download). Replace it once; the
    # entrypoint never ran, so the data volume is still empty.
    if [[ "$REPULLED" == 0 ]] && docker logs ipcms-mariadb 2>&1 | grep -q "exec format error"; then
      REPULLED=1
      echo; echo "  The cached $IPCMS_DB_IMAGE image does not run on this machine (exec format error); downloading it again."
      docker compose down >/dev/null 2>&1 || true
      docker rmi -f "$IPCMS_DB_IMAGE" >/dev/null 2>&1 || true
      docker pull ${DOCKER_ARCH:+--platform "linux/$DOCKER_ARCH"} "$IPCMS_DB_IMAGE" \
        || die "Could not download $IPCMS_DB_IMAGE."
      compose_up
      printf '  waiting for the database'
      continue
    fi
    echo; docker logs --tail 30 ipcms-mariadb 2>&1 || true
    die "The MariaDB container stopped ($DB_STATE) — its log is above.
  On a first run, reset this project's (empty) database and try again:
    docker compose down -v && ./scripts/dev-local.sh"
  fi
  printf '.'; sleep 2
done
echo
if [[ "$DB_HEALTH" != "healthy" ]]; then
  docker logs --tail 30 ipcms-mariadb 2>&1 || true
  die "MariaDB did not become healthy in 5 minutes — its log is above.
  If this is a first run that was interrupted earlier, its data volume is half
  initialised. Reset this project's (empty) database and try again:
    docker compose down -v && ./scripts/dev-local.sh"
fi

say "Preparing backend/.env"
ENV_FILE="$ROOT/backend/.env"
DB_URL="mysql://ipcms:ipcms@127.0.0.1:$DB_PORT/ipcms"
if [[ ! -f "$ENV_FILE" ]]; then
  cp "$ROOT/.env.example" "$ENV_FILE"
  echo "  created backend/.env from .env.example"
fi
set_env() { # set_env KEY VALUE — replace the line, or append it
  if grep -q "^$1=" "$ENV_FILE"; then
    sed -i.bak "s|^$1=.*|$1=$2|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  else
    printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
  fi
}
set_env DATABASE_URL "\"$DB_URL\""
set_env PORT "$API_PORT"
set_env CORS_ORIGIN "\"http://localhost:$WEB_PORT\""
set_env MAIL_HOST localhost
set_env MAIL_PORT "$MAIL_PORT"
if ! grep -qE '^JWT_ACCESS_SECRET=.{32,}' "$ENV_FILE"; then
  set_env JWT_ACCESS_SECRET "$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")"
  echo "  generated a JWT_ACCESS_SECRET"
fi

say "Installing dependencies (first run takes a few minutes)"
(cd backend && pnpm install --frozen-lockfile)
(cd frontend && pnpm install --frozen-lockfile)

say "Applying database migrations"
(cd backend && pnpm prisma migrate deploy)

if [[ "$RESEED" == 1 || ! -f "$ROOT/backend/.dev-seeded" ]]; then
  say "Loading demo data"
  (cd backend && pnpm db:demo) && touch "$ROOT/backend/.dev-seeded"
fi

say "Starting the backend on http://localhost:$API_PORT"
# Job control puts each server in its own process group, so stopping it
# also stops the node processes pnpm/nest/next start underneath.
set -m
(cd backend && PORT="$API_PORT" exec pnpm start:dev > "$LOGS/backend.log" 2>&1) &
BACK_PID=$!
cleanup() {
  trap - EXIT INT TERM
  echo; echo "Stopping servers..."
  for pid in "$BACK_PID" "${FRONT_PID:-}"; do
    [[ -n "$pid" ]] && kill -- "-$pid" 2>/dev/null
  done
  exit 0
}
trap cleanup EXIT INT TERM
printf '  waiting for the API'
for _ in $(seq 1 90); do
  curl -fsS "http://localhost:$API_PORT/health" >/dev/null 2>&1 && break
  kill -0 "$BACK_PID" 2>/dev/null || die "The backend stopped — see .dev-logs/backend.log"
  printf '.'; sleep 2
done
echo
curl -fsS "http://localhost:$API_PORT/health" >/dev/null 2>&1 || die "The API did not start — see .dev-logs/backend.log"

say "Starting the frontend on http://localhost:$WEB_PORT"
(cd frontend && BACKEND_ORIGIN="http://localhost:$API_PORT" exec pnpm dev -p "$WEB_PORT" > "$LOGS/frontend.log" 2>&1) &
FRONT_PID=$!
for _ in $(seq 1 60); do
  curl -fsS -o /dev/null "http://localhost:$WEB_PORT/ar/login" 2>/dev/null && break
  kill -0 "$FRONT_PID" 2>/dev/null || die "The frontend stopped — see .dev-logs/frontend.log"
  sleep 2
done

cat <<EOF

  ✅ IPCMS is running

  Open:      http://localhost:$WEB_PORT/ar
  Sign in:   admin@ipcms.dev   /   ChangeMe123!
  Other demo accounts (same password): ops@ sales@ supervisor@ technician@
    warehouse@ finance@ quality@ marketing@   (all @ipcms.dev)
  Customer portal:  portal@ipcms.dev
  Emails (password-reset codes): http://localhost:$MAIL_UI_PORT
  Testing guide:    docs/testing-guide-ar.md
  Logs:             .dev-logs/backend.log, .dev-logs/frontend.log

  Press Ctrl+C to stop.
EOF
wait
