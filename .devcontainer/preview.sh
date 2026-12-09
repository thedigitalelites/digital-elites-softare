#!/usr/bin/env bash
# Runs a preview copy of the suite, with demo data, inside a GitHub codespace
# (or any machine with Node.js 22 and a PostgreSQL server at DATABASE_URL).
#
#   preview.sh setup    install, create the tables, add demo data, build
#   preview.sh start    start the app and the worker in the background
#   preview.sh stop     stop them
#   preview.sh update   after "git pull": install, migrate, rebuild, restart
#   preview.sh status   show the address, the demo sign-ins and what is running
#
# It is a preview, not a place for real data: demo accounts share one password,
# emails are written to .mail/ instead of being sent, and files stay on this disk.
set -euo pipefail
cd "$(dirname "$0")/.."

RUN_DIR=".preview"
PORT="${PORT:-3000}"
DEMO_PASSWORD="${SEED_PASSWORD:-demo-password-123}"
mkdir -p "$RUN_DIR"

# Settings for this copy. Created once; the secret is random and stays here.
if [ ! -f .env ]; then
  {
    echo "# Written by .devcontainer/preview.sh for the preview. Not for real data."
    echo "DATABASE_URL=${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/tde_suite}"
    echo "APP_SECRET=$(openssl rand -hex 32)"
    echo 'NEXT_PUBLIC_APP_NAME="The Digital Elites"'
    echo "EMAIL_PROVIDER=file"
    echo "FILES_DRIVER=local"
  } > .env
fi

# In a codespace the app is reached through GitHub's forwarded address, and
# GitHub's proxy presents requests as coming from localhost.
if [ -n "${CODESPACE_NAME:-}" ]; then
  export APP_URL="https://${CODESPACE_NAME}-${PORT}.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  export ALLOWED_ORIGINS="localhost:${PORT},*.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  export APP_URL="${APP_URL:-http://localhost:${PORT}}"
fi
export PORT NEXT_TELEMETRY_DISABLED=1

database_url() { grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2-; }

wait_for_database() {
  local url="${DATABASE_URL:-$(database_url)}"
  for _ in $(seq 1 60); do
    if node -e 'const { Client } = require("pg"); const c = new Client({ connectionString: process.argv[1] }); c.connect().then(() => c.end()).then(() => process.exit(0), () => process.exit(1));' "$url" 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  echo "The database did not answer at $url." >&2
  return 1
}

has_users() {
  local url="${DATABASE_URL:-$(database_url)}"
  node -e 'const { Client } = require("pg"); const c = new Client({ connectionString: process.argv[1] }); c.connect().then(() => c.query("select 1 from users limit 1")).then((r) => c.end().then(() => process.exit(r.rowCount ? 0 : 1)), () => process.exit(1));' "$url" 2>/dev/null
}

build() {
  npm run build
  git rev-parse HEAD > "$RUN_DIR/built" 2>/dev/null || date > "$RUN_DIR/built"
}

needs_build() {
  [ ! -f .next/BUILD_ID ] || [ ! -f "$RUN_DIR/built" ] || [ "$(cat "$RUN_DIR/built")" != "$(git rev-parse HEAD 2>/dev/null || echo none)" ]
}

stop() {
  local name group
  for name in app worker; do
    [ -f "$RUN_DIR/$name.pid" ] || continue
    # Each was started in its own process group, so this stops npm and what it started.
    group="$(cat "$RUN_DIR/$name.pid")"
    kill -- "-$group" 2>/dev/null || true
    # The worker finishes the pass it is on before it leaves.
    for _ in $(seq 1 20); do
      kill -0 -- "-$group" 2>/dev/null || break
      sleep 0.5
    done
    kill -KILL -- "-$group" 2>/dev/null || true
    rm -f "$RUN_DIR/$name.pid"
  done
}

running() { [ -f "$RUN_DIR/$1.pid" ] && kill -0 "$(cat "$RUN_DIR/$1.pid")" 2>/dev/null; }

start() {
  if needs_build; then build; fi
  stop
  NODE_ENV=production setsid nohup npm start > "$RUN_DIR/app.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/app.pid"
  NODE_ENV=production setsid nohup npm run worker > "$RUN_DIR/worker.log" 2>&1 < /dev/null &
  echo $! > "$RUN_DIR/worker.pid"
  for _ in $(seq 1 60); do
    if node -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));' "http://localhost:${PORT}/api/health" 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  echo "The app did not start. See $RUN_DIR/app.log." >&2
  return 1
}

status() {
  echo
  echo "The Digital Elites suite (preview)"
  echo "  Address:  $APP_URL"
  if running app; then echo "  App:      running"; else echo "  App:      not running  (bash .devcontainer/preview.sh start)"; fi
  if running worker; then echo "  Worker:   running"; else echo "  Worker:   not running"; fi
  echo
  echo "  Sign in with any of these. The password for all of them is: $DEMO_PASSWORD"
  echo "    owner@example.com    Owner"
  echo "    priya@example.com    Admin"
  echo "    tomas@example.com    Sales rep"
  echo "    aisha@example.com    Delivery member"
  echo "    client@example.com   Client (the portal)"
  echo "  The owner and the admin are asked to set up two-factor sign-in first; the others go straight in."
  echo
  echo "  Emails are written to .mail/ and logs to $RUN_DIR/. Nightly backups are off."
  echo "  This copy is for looking around, not real data."
  echo
}

case "${1:-status}" in
  setup)
    npm ci
    wait_for_database
    npm run db:migrate
    if has_users; then
      echo "The database already has people in it, so the demo data was left out."
    else
      SEED_PASSWORD="$DEMO_PASSWORD" npm run db:seed
    fi
    build
    ;;
  start)
    wait_for_database
    start
    status
    ;;
  stop)
    stop
    ;;
  update)
    npm ci
    wait_for_database
    npm run db:migrate
    build
    start
    status
    ;;
  status)
    # Opening the codespace also wakes the app if it is not running.
    if [ -f .next/BUILD_ID ] && ! running app; then wait_for_database && start || true; fi
    status
    ;;
  *)
    echo "Usage: preview.sh setup | start | stop | update | status" >&2
    exit 2
    ;;
esac
